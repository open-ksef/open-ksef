using System.Diagnostics;
using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using OpenKSeF.Api.IntegrationTests.Infrastructure;
using OpenKSeF.Api.Models;
using OpenKSeF.Domain.Data;
using OpenKSeF.Domain.Entities;
using OpenKSeF.Domain.Enums;
using Xunit.Abstractions;

namespace OpenKSeF.Api.IntegrationTests;

/// <summary>REQ-0059 stocktakes over HTTP on Postgres; AC numbers in test names.</summary>
[Collection(TestcontainersCollection.Name)]
public sealed class StockCountsApiTests : IAsyncLifetime
{
    private const string Supplier = "1111111111";

    private readonly TestcontainersFixture _fixture;
    private readonly ITestOutputHelper _output;
    private readonly OpenKSeFWebApplicationFactory _factory;
    private readonly HttpClient _owner;
    private Guid _tenantId;
    private int _requests;

    public StockCountsApiTests(TestcontainersFixture fixture, ITestOutputHelper output)
    {
        _fixture = fixture;
        _output = output;
        _factory = new OpenKSeFWebApplicationFactory(fixture);
        _owner = _factory.CreateDefaultClient(new SpreadIps(() => Interlocked.Increment(ref _requests)));
    }

    public async Task InitializeAsync()
    {
        _owner.SetBearerToken(await _fixture.GetAccessTokenAsync());
        _tenantId = await CreateTenantAsync();
    }

    public Task DisposeAsync()
    {
        _owner.Dispose();
        return _factory.DisposeAsync().AsTask();
    }

    private string Base => $"/api/tenants/{_tenantId}/stock-counts";

    [Fact]
    public async Task AC1_WorkedExample_676_AndInvoicesUntouched()
    {
        await SeedWorkedExampleAsync();
        var before = await HashAsync("InvoiceHeaders", "InvoiceLines");

        var count = await CreateAsync(180);

        Assert.Equal(("Draft", 180, "Net", "Remanent test", 0, 2, 0m), (count.Status, count.Days, count.PriceBasis, count.CompanyName, count.ItemCount, count.UnmarkedCount, count.Total));
        Assert.Equal([(15m, 62.00m, true), (30m, 45.00m, true)], count.Rows.Select(r => (r.BoughtQuantity!.Value, r.Price!.Value, r.PriceJump)));
        Assert.All(count.Rows, r => Assert.Null(r.NewerPrice));
        Assert.Equal(new DateOnly(2026, 6, 10), count.Rows[0].LastPurchaseOn);

        Assert.Equal(496.00m, (await PatchRowAsync(count, count.Rows[0], new { quantity = 8 })).Value);
        Assert.Equal(180.00m, (await PatchRowAsync(count, count.Rows[1], new { quantity = 4 })).Value);
        count = await GetAsync(count.Id);
        Assert.Equal((2, 0, 676.00m), (count.ItemCount, count.UnmarkedCount, count.Total));
        Assert.Equal((2, 0, 676.00m), (await ListAsync()).Select(c => (c.ItemCount, c.UnmarkedCount, c.Total)).Single());

        var purchases = await _owner.GetFromJsonAsync<List<StockCountPurchaseResponse>>($"{Base}/{count.Id}/rows/{count.Rows[0].Id}/purchases");
        Assert.Equal([(new DateOnly(2026, 6, 10), 10m, 62.00m, "PLN"), (new DateOnly(2026, 5, 20), 5m, 58.00m, "PLN")],
            purchases!.Select(p => (p.IssueDate, p.Quantity!.Value, p.UnitPrice!.Value, p.Currency)));

        await LoadAsync(count.Id, 365);
        await CloseAsync(count.Id);
        await OkAsync(_owner.PostAsync($"{Base}/{count.Id}/reopen", null));
        Assert.Equal(HttpStatusCode.NoContent, (await _owner.DeleteAsync($"{Base}/{count.Id}")).StatusCode);
        Assert.Equal(before, await HashAsync("InvoiceHeaders", "InvoiceLines"));
        Assert.Equal(0, await CountRowsAsync(count.Id));
    }

    [Fact]
    public async Task WireShape_MatchesPlan()
    {
        await SeedAsync(Invoice("2026-06-01", Line("Kawa", 1, 10)));
        var count = await CreateAsync();

        var json = await _owner.GetStringAsync($"{Base}/{count.Id}");
        _output.WriteLine(json);
        using var document = JsonDocument.Parse(json);
        var root = document.RootElement;

        Assert.Equal(["id", "countDate", "status", "createdAt", "itemCount", "unmarkedCount", "total", "days", "priceBasis", "companyName", "nip", "closedAt", "rows"],
            root.EnumerateObject().Select(p => p.Name));
        Assert.Equal(["id", "groupKey", "isManual", "name", "unit", "quantity", "boughtQuantity", "price", "priceTyped", "marketPrice", "valuationPrice", "value", "currency",
            "originalPrice", "lastPurchaseOn", "supplierName", "thirdPartyOwner", "priceJump", "correctionHint", "newerPrice", "createdAt"],
            root.GetProperty("rows")[0].EnumerateObject().Select(p => p.Name));
        Assert.Equal("2026-06-30", root.GetProperty("countDate").GetString());
        Assert.Equal(JsonValueKind.Number, root.GetProperty("rows")[0].GetProperty("price").ValueKind);
    }

    [Fact]
    public async Task AC2_AC3_AC29_Grouping()
    {
        await SeedAsync(
            Invoice("2026-06-10", Line("Sto", 1, 100), Line("Prog", 1, 100), Line("Kawa  Ziarnista", 1, 10, "szt"), Line("Mąka", 1, 5, "kg"), Line("Gratis", 2, 0)),
            Invoice("2026-06-01", Line("Sto", 1, 80), Line("Prog", 1, 79.99m), Line("kawa ziarnista", 1, 10, "SZT."), Line("Mąka", 1, 5, "szt."), Line("Gratis", 3, 36)));

        var rows = (await CreateAsync()).Rows;

        Assert.Single(Named(rows, "Sto"));
        Assert.Equal([100.00m, 79.99m], Named(rows, "Prog").Select(r => r.Price!.Value));
        Assert.Equal((2m, "Kawa  Ziarnista"), Named(rows, "Kawa").Select(r => (r.BoughtQuantity!.Value, r.Name)).Single());
        Assert.Equal(2, Named(rows, "Mąka").Count);
        Assert.Equal((5m, 12.00m), Named(rows, "Gratis").Select(r => (r.BoughtQuantity!.Value, r.Price!.Value)).Single());
    }

    [Fact]
    public async Task AC4_AC5_Discount_Basis_TypedPriceStays()
    {
        await SeedAsync(Invoice("2026-06-01",
            new InvoiceLine { Name = "Rabat", Unit = "szt.", Quantity = 10, UnitPriceNet = 10, UnitPriceGross = 12.3m, AmountNet = 90, AmountGross = 110.7m, VatRate = "23" },
            Line("Towar", 1, 100), Line("Wpisany", 1, 100),
            new InvoiceLine { Name = "Bez stawki", Unit = "szt.", Quantity = 1, UnitPriceNet = 7, UnitPriceGross = 7, AmountNet = 7, AmountGross = 7 }));
        var count = await CreateAsync(basis: "Gross");
        Assert.Equal(123.00m, Named(count.Rows, "Towar").Single().Price);
        Assert.Null(Named(count.Rows, "Bez stawki").Single().Price);
        await PatchRowAsync(count, Named(count.Rows, "Wpisany").Single(), new { price = 55.5m });

        count = await PatchCountAsync(count.Id, new { priceBasis = "Net" });

        Assert.Equal([7.00m, 9.00m, 100.00m, 55.50m], new[] { "Bez stawki", "Rabat", "Towar", "Wpisany" }.Select(n => Named(count.Rows, n).Single().Price!.Value));
        Assert.Equal("Net", count.PriceBasis);
    }

    [Fact]
    public async Task AC6_AC8_AC9_AC30_Period_SkippedTypes_Notices()
    {
        await SeedAsync(
            Invoice("2026-05-31", Line("Pierwszy dzień", 1, 1)),
            Invoice("2026-05-30", Line("Za stary", 1, 1)),
            Invoice("2026-07-02", Line("Po spisie", 1, 1)),
            Invoice("2026-06-30", type: null, Line("Bez typu", 1, 1)),
            Invoice("2026-06-05", Line("Kawa", 3, 30)),
            Invoice("2026-06-06", "Kor", Line("KAWA", 2, 20)),
            Invoice("2026-06-07", "Zal", Line("Zaliczka", 1, 1)),
            Invoice("2026-06-08"),
            Invoice("2026-06-09", Line("Nazwany", 1, 1), Line(" ", 1, 1)),
            Invoice("2026-06-11", Line("Zwrot", -1, 5), Line("Upust", 1, -5), Line("Zwykły", 1, 5)));

        var count = await CreateAsync(30);

        Assert.Equal(["BEZ TYPU", "KAWA", "NAZWANY", "PIERWSZY DZIEŃ", "ZWYKŁY"], count.Rows.Select(r => r.Name.ToUpperInvariant()).Order(StringComparer.Ordinal));
        var coffee = Named(count.Rows, "Kawa").Single();
        Assert.Equal((3m, true), (coffee.BoughtQuantity!.Value, coffee.CorrectionHint));
        Assert.All(count.Rows.Where(r => r.Id != coffee.Id), r => Assert.False(r.CorrectionHint));

        var notices = await NoticesAsync(count.Id);
        Assert.Null(notices.OldestInvoiceDate);
        Assert.Equal(new DateOnly(2026, 6, 6), Assert.Single(notices.Corrections).IssueDate);
        Assert.Equal([9, 8, 7], notices.NotLoaded.Select(i => i.IssueDate.Day));
        Assert.Equal((2, 11), (notices.NegativeLines.LineCount, Assert.Single(notices.NegativeLines.Invoices).IssueDate.Day));

        await LoadAsync(count.Id, 32);
        Assert.Equal(new DateOnly(2026, 5, 30), (await NoticesAsync(count.Id)).OldestInvoiceDate);
    }

    [Fact]
    public async Task NoInvoices_EmptyCount_ZeroItemsCanClose()
    {
        var count = await CreateAsync();

        Assert.Empty(count.Rows);
        var notices = await NoticesAsync(count.Id);
        Assert.Null(notices.OldestInvoiceDate);
        Assert.Empty(notices.Corrections.Concat(notices.NotLoaded).Concat(notices.NegativeLines.Invoices));
        Assert.Equal("Closed", (await CloseAsync(count.Id)).Status);
    }

    [Fact]
    public async Task AC7_ForeignCurrency_BlocksClosingUntilPlnTyped()
    {
        var invoice = Invoice("2026-06-01", Line("Import", 2, 25));
        invoice.Currency = "EUR";
        await SeedAsync(invoice);
        var count = await CreateAsync();
        var row = Assert.Single(count.Rows);
        Assert.Equal((null, "EUR", 12.50m), (row.Price, row.Currency, row.OriginalPrice!.Value));

        await PatchRowAsync(count, row, new { quantity = 2 });
        await ConflictAsync("REM-PRICE-MISSING", _owner.PostAsync($"{Base}/{count.Id}/close", null));
        await PatchRowAsync(count, row, new { price = 54.2m });

        Assert.Equal(108.40m, (await CloseAsync(count.Id)).Total);
    }

    [Fact]
    public async Task AC14_AC25_AC26_MarketPrice_AndUnitChange()
    {
        await SeedAsync(Invoice("2026-06-01", Line("Tani", 1, 50), Line("Drogi", 1, 100), Line("Sztuki", 1, 1), Line("Bez jednostki", 1, 1, null)));
        var count = await CreateAsync();

        Assert.Equal((60.00m, 30.00m), Valued(await PatchRowAsync(count, Named(count.Rows, "Tani").Single(), new { quantity = 2, marketPrice = 30 })));

        var expensive = Named(count.Rows, "Drogi").Single();
        await PatchRowAsync(count, expensive, new { quantity = 1, marketPrice = 90 });
        var repriced = await PatchRowAsync(count, expensive, new { price = 80 });
        Assert.Equal((80.00m, 90.00m), (repriced.Value!.Value, repriced.MarketPrice!.Value));

        var pieces = Named(count.Rows, "Sztuki").Single();
        await PatchRowAsync(count, pieces, new { marketPrice = 0.8m });
        var sameUnit = await PatchRowAsync(count, pieces, new { unit = "SZT" });
        Assert.Equal((1.00m, 0.80m), (sameUnit.Price, sameUnit.MarketPrice));
        var carton = await PatchRowAsync(count, pieces, new { unit = "karton" });
        Assert.Equal((null, null, true), (carton.Price, carton.MarketPrice, carton.PriceTyped));

        var blank = Named(count.Rows, "Bez jednostki").Single();
        Assert.Null(blank.Unit);
        await PatchRowAsync(count, blank, new { marketPrice = 0.8m });
        var filled = await PatchRowAsync(count, blank, new { unit = "szt." });
        Assert.Equal((1.00m, 0.80m, "szt."), (filled.Price, filled.MarketPrice, filled.Unit));

        var both = await PatchRowAsync(count, pieces, new { price = 12, unit = "opak." });
        Assert.Equal((12.00m, "opak."), (both.Price, both.Unit));
        count = await PatchCountAsync(count.Id, new { priceBasis = "Gross" });
        Assert.Equal(12.00m, Named(count.Rows, "Sztuki").Single().Price);
    }

    [Fact]
    public async Task AC15_AC23_ThirdPartyGoods_NoValue_NeedUnitToClose()
    {
        await SeedAsync(Invoice("2026-06-01", Line("Bez jednostki", 5, 50, null), Line("Poszło bez j.m.", 1, 1, null), Line("Nieoznaczony", 1, 1, null)));
        var count = await CreateAsync();
        var own = await AddRowAsync(count.Id, new { name = " Własny ", unit = "kg", quantity = 2.5m, price = 4 });
        var foreign = await AddRowAsync(count.Id, new { name = "Komis", unit = "szt.", quantity = 3, thirdPartyOwner = "Jan Testowy" });
        Assert.Equal(("Własny", true, 10.00m, "PLN"), (own.Name, own.IsManual, own.Value!.Value, own.Currency));
        Assert.Equal((null, null, "Jan Testowy"), (foreign.Price, foreign.Value, foreign.ThirdPartyOwner));
        Assert.Equal((2, 10.00m), ((await GetAsync(count.Id)).ItemCount, (await GetAsync(count.Id)).Total));
        Assert.Equal("Anna Testowa", (await PatchRowAsync(count, foreign, new { thirdPartyOwner = "Anna Testowa" })).ThirdPartyOwner);
        await InvalidAsync("REM-VAL-PRICE", PatchAsync(count.Id, foreign.Id, new { price = 5 }));
        await InvalidAsync("REM-VAL-OWNER", PatchAsync(count.Id, own.Id, new { thirdPartyOwner = "X" }));

        await PatchRowAsync(count, Named(count.Rows, "Poszło").Single(), new { quantity = 0 });
        var noUnit = Named(count.Rows, "Bez jednostki").Single();
        await PatchRowAsync(count, noUnit, new { quantity = 5 });
        var message = await ConflictAsync("REM-UNIT-MISSING", _owner.PostAsync($"{Base}/{count.Id}/close", null));
        Assert.Contains("jednostki", message);
        Assert.Equal("Draft", (await GetAsync(count.Id)).Status);
        await PatchRowAsync(count, noUnit, new { unit = "szt." });

        await WithDbAsync(db => db.StockCountRows.Where(r => r.Id == foreign.Id).ExecuteUpdateAsync(s => s.SetProperty(r => r.Unit, (string?)null)));
        await ConflictAsync("REM-UNIT-MISSING", _owner.PostAsync($"{Base}/{count.Id}/close", null));
        await PatchRowAsync(count, foreign, new { unit = "szt." });

        var closed = await CloseAsync(count.Id);
        Assert.Equal((3, 1, 60.00m), (closed.ItemCount, closed.UnmarkedCount, closed.Total));
    }

    [Fact]
    public async Task AC24_CompanyName_CopiedAndRequiredToClose()
    {
        await WithDbAsync(db => db.Tenants.Where(t => t.Id == _tenantId).ExecuteUpdateAsync(s => s.SetProperty(t => t.DisplayName, (string?)null)));
        var count = await CreateAsync();
        Assert.Equal("", count.CompanyName);
        await ConflictAsync("REM-COMPANY-MISSING", _owner.PostAsync($"{Base}/{count.Id}/close", null));
        await InvalidAsync("REM-VAL-COMPANY", _owner.PatchAsJsonAsync($"{Base}/{count.Id}", new { companyName = " " }));

        await PatchCountAsync(count.Id, new { companyName = "Sklep Testowy" });
        Assert.Equal("Sklep Testowy", (await CloseAsync(count.Id)).CompanyName);

        await OkAsync(_owner.PutAsJsonAsync($"/api/tenants/{_tenantId}/seller-profile", new { legalName = "Nazwa z danych do faktur", cashAccounting = false }));
        Assert.Equal("Nazwa z danych do faktur", (await CreateAsync()).CompanyName);
    }

    [Fact]
    public async Task AC16_AC17_AC22_Closed_IsReadOnlySnapshot_WithHistory()
    {
        await SeedAsync(Invoice("2026-06-01", Line("A", 1, 10), Line("B", 1, 20), Line("C", 1, 30), Line("D", 1, 40)));
        var count = await CreateAsync();
        var row = Named(count.Rows, "A").Single();
        await PatchRowAsync(count, row, new { quantity = 1, unit = "" }, HttpStatusCode.BadRequest);
        await PatchRowAsync(count, row, new { quantity = 1, price = 0 });
        await ConflictAsync("REM-PRICE-MISSING", _owner.PostAsync($"{Base}/{count.Id}/close", null));
        await ConflictAsync("REM-NOT-CLOSED", _owner.PostAsync($"{Base}/{count.Id}/reopen", null));
        Assert.Empty(await HistoryAsync());
        await PatchRowAsync(count, row, new { price = 10 });

        Assert.Equal((1, 3, 10.00m), Totals(await CloseAsync(count.Id)));
        var snapshot = await _owner.GetStringAsync($"{Base}/{count.Id}");

        await SeedAsync(Invoice("2026-06-02", Line("A", 1, 11)), Invoice("2026-06-03", "Kor", Line("A", 1, 1)));
        await WithDbAsync(db => db.InvoiceHeaders.Where(h => h.TenantId == _tenantId && h.IssueDate < new DateTime(2026, 6, 2, 0, 0, 0, DateTimeKind.Utc)).ExecuteDeleteAsync());
        foreach (var write in new Func<Task<HttpResponseMessage>>[]
        {
            () => PatchAsync(count.Id, row.Id, new { quantity = 2 }),
            () => _owner.PostAsJsonAsync($"{Base}/{count.Id}/rows", new { name = "X", unit = "szt.", quantity = 1 }),
            () => _owner.PostAsJsonAsync($"{Base}/{count.Id}/rows/mark-gone", new { rowIds = count.Rows.Select(r => r.Id) }),
            () => _owner.PostAsJsonAsync($"{Base}/{count.Id}/load", new { days = 30 }),
            () => _owner.PatchAsJsonAsync($"{Base}/{count.Id}", new { companyName = "X" }),
            () => _owner.PostAsync($"{Base}/{count.Id}/close", null),
            () => _owner.DeleteAsync($"{Base}/{count.Id}"),
        })
            await ConflictAsync("REM-CLOSED", write());
        Assert.Equal(snapshot, await _owner.GetStringAsync($"{Base}/{count.Id}"));
        Assert.Single((await _owner.GetFromJsonAsync<List<StockCountPurchaseResponse>>($"{Base}/{count.Id}/rows/{row.Id}/purchases"))!);

        var reopened = await OkAsync<StockCountResponse>(_owner.PostAsync($"{Base}/{count.Id}/reopen", null));
        Assert.Equal(("Draft", null, 4), (reopened.Status, reopened.ClosedAt, reopened.Rows.Count));
        Assert.Equal(HttpStatusCode.NoContent, (await _owner.DeleteAsync($"{Base}/{count.Id}")).StatusCode);
        Assert.Equal([("stockCount.deleted", "2026-06-30"), ("stockCount.reopened", "2026-06-30"), ("stockCount.closed", "2026-06-30")],
            (await HistoryAsync()).Select(e => (e.Action, e.Target!)));
    }

    [Fact]
    public async Task AC12_AC27_Reload_KeepsMarkedEditedManual_NoDuplicates()
    {
        await SeedAsync(
            Invoice("2026-06-20", Line("Oznaczony", 1, 10), Line("Poszło", 1, 10), Line("Edytowany", 1, 10), Line("Zwykły", 1, 10)),
            Invoice("2026-04-10", Line("Stary", 1, 10), Line("Stary oznaczony", 1, 10), Line("Zwykły", 4, 40)));
        var count = await CreateAsync(90);
        await PatchRowAsync(count, Named(count.Rows, "Oznaczony").Single(), new { quantity = 5.125m, name = "Moja nazwa", unit = "kg", price = 3 });
        await PatchRowAsync(count, Named(count.Rows, "Stary oznaczony").Single(), new { quantity = 1 });
        await PatchRowAsync(count, Named(count.Rows, "Poszło").Single(), new { quantity = 0 });
        await PatchRowAsync(count, Named(count.Rows, "Edytowany").Single(), new { unit = "karton", price = 7.77m, marketPrice = 5 });
        await AddRowAsync(count.Id, new { name = "Ręczny", unit = "szt.", quantity = 1, price = 2 });
        var all = await HashAsync("StockCountRows", "StockCountPurchases");
        var plain = Named(count.Rows, "Zwykły").Single();

        await LoadAsync(count.Id, 90);
        await LoadAsync(count.Id, 90);
        Assert.Equal(all, await HashAsync("StockCountRows", "StockCountPurchases"));

        var shorter = await LoadAsync(count.Id, 30);
        Assert.Empty(shorter.Rows.Where(r => r.Name == "Stary"));
        Assert.Equal((plain.Id, 1m), (Named(shorter.Rows, "Zwykły").Single().Id, Named(shorter.Rows, "Zwykły").Single().BoughtQuantity!.Value));
        Assert.Equal((5.125m, "kg", 3.00m), shorter.Rows.Where(r => r.Name == "Moja nazwa").Select(r => (r.Quantity!.Value, r.Unit!, r.Price!.Value)).Single());
        Assert.Equal((null, "karton", 7.77m, 5.00m), shorter.Rows.Where(r => r.Name == "Edytowany").Select(r => (r.Quantity, r.Unit!, r.Price!.Value, r.MarketPrice!.Value)).Single());
        Assert.Equal(1m, shorter.Rows.Single(r => r.Name == "Stary oznaczony").Quantity);
        Assert.Equal(0m, shorter.Rows.Single(r => r.Name == "Poszło").Quantity);
        Assert.Single(shorter.Rows, r => r.IsManual);

        var longer = await LoadAsync(count.Id, 90);
        Assert.Equal((7, 5m), (longer.Rows.Count, Named(longer.Rows, "Zwykły").Single().BoughtQuantity!.Value));
        await WithDbAsync(async db => Assert.Equal(7, await db.StockCountPurchases.CountAsync(p => p.StockCountId == count.Id)));
    }

    [Fact]
    public async Task AC28_NewPurchaseOfMarkedProduct_SecondRow_NewerPrice()
    {
        await SeedAsync(Invoice("2026-06-01", Line("Kawa", 5, 50), Line("Podział", 1, 100)), Invoice("2026-05-20", Line("Podział", 1, 50)));
        var count = await CreateAsync();
        await PatchRowAsync(count, Named(count.Rows, "Kawa").Single(), new { quantity = 5 });
        foreach (var row in Named(count.Rows, "Podział"))
            await PatchRowAsync(count, row, new { quantity = 1 });
        Assert.All((await LoadAsync(count.Id, 90)).Rows, r => Assert.Null(r.NewerPrice));

        await SeedAsync(Invoice("2026-06-10", Line("Kawa", 2, 22)));
        var rows = Named((await LoadAsync(count.Id, 90)).Rows, "Kawa");

        Assert.Equal([(null, 11.00m, 2m, null, false), (5m, 10.00m, 5m, 11.00m, false)],
            rows.Select(r => (r.Quantity, r.Price!.Value, r.BoughtQuantity!.Value, r.NewerPrice, r.PriceJump)));

        var gross = Named((await PatchCountAsync(count.Id, new { priceBasis = "Gross" })).Rows, "Kawa");
        Assert.Equal([(13.53m, null), (12.30m, 13.53m)], gross.Select(r => (r.Price!.Value, r.NewerPrice)));

        await WithDbAsync(db => db.InvoiceHeaders.Where(h => h.TenantId == _tenantId && h.IssueDate > new DateTime(2026, 6, 5, 0, 0, 0, DateTimeKind.Utc)).ExecuteDeleteAsync());
        Assert.Null(Assert.Single(Named((await LoadAsync(count.Id, 90)).Rows, "Kawa")).NewerPrice);
    }

    [Fact]
    public async Task AC34_AC35_Drift_OneRow_Promotion_TwoRows()
    {
        await SeedAsync(
            Invoice("2026-06-05", Line("Dryf", 1, 130), Line("Promocja", 1, 100)), Invoice("2026-06-04", Line("Dryf", 1, 118), Line("Promocja", 1, 70)),
            Invoice("2026-06-03", Line("Dryf", 1, 107), Line("Promocja", 1, 102)), Invoice("2026-06-02", Line("Dryf", 1, 97)), Invoice("2026-06-01", Line("Dryf", 1, 88)));

        var rows = (await CreateAsync()).Rows;

        Assert.Equal((130.00m, 5m, false), Named(rows, "Dryf").Select(r => (r.Price!.Value, r.BoughtQuantity!.Value, r.PriceJump)).Single());
        Assert.Equal([(100.00m, 2m, true), (70.00m, 1m, true)], Named(rows, "Promocja").Select(r => (r.Price!.Value, r.BoughtQuantity!.Value, r.PriceJump)));
    }

    [Fact]
    public async Task AC36_ReloadWithMarkedRow_SplitsAsIfUnmarked()
    {
        await SeedAsync(Invoice("2026-06-20", Line("Kawa", 1, 62)), Invoice("2026-06-01", Line("Kawa", 1, 45)));
        var count = await CreateAsync();
        Assert.All(count.Rows, r => Assert.True(r.PriceJump));
        await PatchRowAsync(count, count.Rows[0], new { quantity = 8 });
        var same = await LoadAsync(count.Id, 90);
        Assert.Equal(count.Rows.Select(r => (r.Id, r.Price, r.PriceJump)), same.Rows.Select(r => (r.Id, r.Price, r.PriceJump)));

        await SeedAsync(Invoice("2026-06-10", Line("Kawa", 1, 52)));
        var rows = (await LoadAsync(count.Id, 90)).Rows;

        Assert.Equal(same.Rows[0] with { PriceJump = false }, rows[0]);
        Assert.Equal((count.Rows[1].Id, 52.00m, 2m, null, false), (rows[1].Id, rows[1].Price!.Value, rows[1].BoughtQuantity!.Value, rows[1].Quantity, rows[1].PriceJump));
        Assert.Equal(2, rows.Count);
    }

    [Fact]
    public async Task Reload_MarkedPriceBetweenTwoOthers_StillBridgesThem()
    {
        await SeedAsync(Invoice("2026-06-10", Line("Kawa", 1, 107)));
        var count = await CreateAsync();
        await PatchRowAsync(count, count.Rows[0], new { quantity = 1 });
        await SeedAsync(Invoice("2026-06-20", Line("Kawa", 1, 130)), Invoice("2026-06-01", Line("Kawa", 1, 88)));

        var rows = (await LoadAsync(count.Id, 90)).Rows;

        Assert.Equal([(130.00m, 2m, null, false), (107.00m, 1m, 1m, false)],
            rows.Select(r => (r.Price!.Value, r.BoughtQuantity!.Value, r.Quantity, r.PriceJump)));
    }

    [Theory]
    [InlineData(1)]
    [InlineData(2)]
    [InlineData(3)]
    public async Task RandomMarksAndReloads_EveryPurchaseInExactlyOneRow_KeptRowsUnchanged(int seed)
    {
        var random = new Random(seed);
        var lines = new Dictionary<Guid, DateOnly>();
        await SeedRandomAsync(40);
        await AddRowAsync((await CreateAsync()).Id, new { name = "Ręczny", unit = "szt.", quantity = 1, price = 2 });
        var id = (await ListAsync()).Single().Id;

        for (var round = 0; round < 12; round++)
        {
            var count = await GetAsync(id);
            foreach (var row in count.Rows.OrderBy(_ => random.Next()).Take(4))
                await PatchRowAsync(count, row, random.Next(4) switch
                {
                    0 => new { quantity = (decimal?)null },
                    1 => new { quantity = 0 },
                    2 => new { price = random.Next(1, 200) },
                    _ => (object)new { quantity = random.Next(1, 9), name = $"Nazwa {round}" },
                });
            if (random.Next(2) == 0)
                await SeedRandomAsync(5);
            var (kept, keptPurchases) = await KeptAsync();
            var invoices = await HashAsync("InvoiceHeaders", "InvoiceLines");

            var days = random.Next(5, 120);
            var loaded = await LoadAsync(id, days);

            var (keptAfter, _) = await KeptAsync();
            Assert.Equal(kept, keptAfter);
            var from = new DateOnly(2026, 6, 30).AddDays(-days);
            await WithDbAsync(async db =>
            {
                var purchases = await db.StockCountPurchases.AsNoTracking().Where(p => p.StockCountId == id).ToListAsync();
                Assert.Equal(lines.Where(l => l.Value >= from).Select(l => l.Key).Union(keptPurchases.Keys).Order(), purchases.Select(p => p.InvoiceLineId).Order());
                Assert.All(keptPurchases, k => Assert.Equal(k.Value, purchases.Single(p => p.InvoiceLineId == k.Key).RowId));
                var bought = purchases.GroupBy(p => p.RowId).ToDictionary(g => g.Key, g => g.Sum(p => p.Quantity));
                Assert.Equal(loaded.Rows.Where(r => !r.IsManual).ToDictionary(r => r.Id, r => r.BoughtQuantity), bought);
            });
            Assert.Equal(invoices, await HashAsync("InvoiceHeaders", "InvoiceLines"));
            var once = await HashAsync("StockCountRows", "StockCountPurchases");
            await LoadAsync(id, days);
            Assert.Equal(once, await HashAsync("StockCountRows", "StockCountPurchases"));
        }

        async Task SeedRandomAsync(int invoices)
        {
            var seeded = Enumerable.Range(0, invoices).Select(_ => Invoice(
                new DateOnly(2026, 6, 30).AddDays(-random.Next(0, 120)).ToString("yyyy-MM-dd"),
                Enumerable.Range(0, 3).Select(_ => Line($"Towar {random.Next(4)}", random.Next(1, 5), random.Next(6) == 0 ? 0 : random.Next(10, 200))).ToArray())).ToArray();
            foreach (var invoice in seeded)
                foreach (var line in invoice.Lines)
                    lines[line.Id] = DateOnly.FromDateTime(invoice.IssueDate);
            await SeedAsync(seeded);
        }

        async Task<(List<string> Rows, Dictionary<Guid, Guid> Purchases)> KeptAsync()
        {
            var rows = new List<string>();
            var purchases = new Dictionary<Guid, Guid>();
            await WithDbAsync(async db =>
            {
                var kept = db.StockCountRows.AsNoTracking().Where(r => r.StockCountId == id && (r.GroupKey == null || r.Quantity != null || r.Edited));
                foreach (var row in await kept.OrderBy(r => r.Id).ToListAsync())
                {
                    (row.NewerPrice, row.PriceJump, row.CorrectionHint) = (null, false, false);
                    rows.Add(JsonSerializer.Serialize(row));
                }

                purchases = await db.StockCountPurchases.Where(p => kept.Any(r => r.Id == p.RowId)).ToDictionaryAsync(p => p.InvoiceLineId, p => p.RowId);
            });
            return (rows, purchases);
        }
    }

    [Fact]
    public async Task AC11_MarkGone_OnlyUnmarkedListedRows()
    {
        await SeedAsync(Invoice("2026-06-01", Line("A", 1, 1), Line("B", 1, 1), Line("C", 1, 1)));
        var count = await CreateAsync();
        var (a, b, c) = (Named(count.Rows, "A").Single(), Named(count.Rows, "B").Single(), Named(count.Rows, "C").Single());
        await PatchRowAsync(count, a, new { quantity = 3 });

        Assert.Equal(HttpStatusCode.NoContent, (await _owner.PostAsJsonAsync($"{Base}/{count.Id}/rows/mark-gone", new { rowIds = new[] { a.Id, b.Id } })).StatusCode);

        count = await GetAsync(count.Id);
        Assert.Equal([3m, 0m, null], new[] { a, b, c }.Select(r => count.Rows.Single(x => x.Id == r.Id).Quantity));
        await PatchRowAsync(count, b, new { quantity = (decimal?)null });
        Assert.Equal(2, (await GetAsync(count.Id)).UnmarkedCount);
        await InvalidAsync("REM-VAL-ROWS", _owner.PostAsJsonAsync($"{Base}/{count.Id}/rows/mark-gone", new { rowIds = Array.Empty<Guid>() }));
    }

    [Fact]
    public async Task AC32_List_NewestCountDateThenNewestCreated()
    {
        var first = await CreateAsync();
        var second = await CreateAsync();
        var older = await CreateAsync(date: "2026-05-31");

        var list = await ListAsync();

        Assert.Equal([second.Id, first.Id, older.Id], list.Select(c => c.Id));
        Assert.True(list[0].CreatedAt > list[1].CreatedAt);
    }

    [Theory]
    [InlineData("REM-VAL-DATE", "1999-12-31", 90, "Net")]
    [InlineData("REM-VAL-DATE", "2999-01-01", 90, "Net")]
    [InlineData("REM-VAL-DATE", null, 90, "Net")]
    [InlineData("REM-VAL-DAYS", "2026-06-30", 0, "Net")]
    [InlineData("REM-VAL-DAYS", "2026-06-30", 731, "Net")]
    [InlineData("REM-VAL-BASIS", "2026-06-30", 90, "net")]
    [InlineData("REM-VAL-BASIS", "2026-06-30", 90, null)]
    public async Task Create_Validation(string code, string? countDate, int days, string? priceBasis)
    {
        await InvalidAsync(code, _owner.PostAsJsonAsync(Base, new { countDate, days, priceBasis }));
        Assert.Empty(await ListAsync());
    }

    [Fact]
    public async Task Rows_Validation_ChangesNothing()
    {
        await SeedAsync(Invoice("2026-06-01", Line("A", 1, 10)));
        var count = await CreateAsync();
        var row = Assert.Single(count.Rows);
        var before = await HashAsync("StockCountRows");

        foreach (var (code, body) in new (string, object)[]
        {
            ("REM-VAL-QTY", new { quantity = -1 }), ("REM-VAL-QTY", new { quantity = 1.0001m }), ("REM-VAL-QTY", new { quantity = 1_000_000_000 }),
            ("REM-VAL-NAME", new { name = (string?)null }), ("REM-VAL-NAME", new { name = new string('x', 513) }), ("REM-VAL-UNIT", new { unit = " " }),
            ("REM-VAL-PRICE", new { price = -1 }), ("REM-VAL-PRICE", new { price = 1.001m }), ("REM-VAL-PRICE", new { price = 1_000_000_000 }),
            ("REM-VAL-MARKET", new { marketPrice = 10 }), ("REM-VAL-MARKET", new { marketPrice = 0 }), ("REM-VAL-MARKET", new { marketPrice = 1.001m }),
            ("REM-VAL-MARKET", new { price = (decimal?)null, marketPrice = 1 }),
        })
            await InvalidAsync(code, PatchAsync(count.Id, row.Id, body));
        foreach (var (code, body) in new (string, object)[]
        {
            ("REM-VAL-QTY", new { name = "X", unit = "kg", quantity = 0 }), ("REM-VAL-QTY", new { name = "X", unit = "kg" }),
            ("REM-VAL-UNIT", new { name = "X", quantity = 1 }), ("REM-VAL-NAME", new { unit = "kg", quantity = 1 }),
            ("REM-VAL-OWNER", new { name = "X", unit = "kg", quantity = 1, thirdPartyOwner = " " }),
            ("REM-VAL-PRICE", new { name = "X", unit = "kg", quantity = 1, price = 1, thirdPartyOwner = "Y" }),
        })
            await InvalidAsync(code, _owner.PostAsJsonAsync($"{Base}/{count.Id}/rows", body));

        Assert.Equal(before, await HashAsync("StockCountRows"));
        await PatchRowAsync(count, row, new { });
        Assert.Equal(before, await HashAsync("StockCountRows"));
    }

    [Fact]
    public async Task RowOfAnotherCount_Returns404_AndStays()
    {
        await SeedAsync(Invoice("2026-06-01", Line("A", 1, 10)));
        var one = await CreateAsync();
        var two = await CreateAsync();

        Assert.Equal(HttpStatusCode.NotFound, (await PatchAsync(one.Id, two.Rows[0].Id, new { quantity = 9 })).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await _owner.GetAsync($"{Base}/{one.Id}/rows/{two.Rows[0].Id}/purchases")).StatusCode);
        await _owner.PostAsJsonAsync($"{Base}/{one.Id}/rows/mark-gone", new { rowIds = new[] { two.Rows[0].Id } });

        Assert.Null((await GetAsync(two.Id)).Rows[0].Quantity);
    }

    [Fact]
    public async Task AC13_TwoMembers_DifferentRowsAndFields_AllSaved_WithoutWaiting()
    {
        await SeedAsync(Invoice("2026-06-01", Enumerable.Range(0, 40).Select(i => Line($"Towar {i:D2}", 1, 10)).ToArray()));
        var count = await CreateAsync();
        using var employee = await CreateEmployeeAsync();
        var half = count.Rows.Count / 2;

        await Task.WhenAll(
            SaveEachAsync(_owner, count.Rows.Take(half)),
            SaveEachAsync(employee, count.Rows.Skip(half)),
            OkAsync(PatchAsync(count.Id, count.Rows[^1].Id, new { price = 12 })));

        var saved = await GetAsync(count.Id);
        Assert.All(saved.Rows, r => Assert.Equal(7m, r.Quantity));
        Assert.Equal(12.00m, saved.Rows.Single(r => r.Id == count.Rows[^1].Id).Price);

        await HoldingAsync(count.Id, "FOR SHARE", db => db.StockCountRows.Where(r => r.Id == count.Rows[0].Id).ExecuteUpdateAsync(s => s.SetProperty(r => r.Quantity, 1m)),
            async release =>
            {
                await OkAsync(employee.PatchAsJsonAsync($"{Base}/{count.Id}/rows/{count.Rows[1].Id}", new { quantity = 2 })).WaitAsync(TimeSpan.FromSeconds(10));
                await release();
            });
        saved = await GetAsync(count.Id);
        Assert.Equal([1m, 2m], count.Rows.Take(2).Select(r => saved.Rows.Single(x => x.Id == r.Id).Quantity!.Value));

        async Task SaveEachAsync(HttpClient client, IEnumerable<StockCountRowResponse> rows)
        {
            foreach (var row in rows)
                await OkAsync(client.PatchAsJsonAsync($"{Base}/{count.Id}/rows/{row.Id}", new { quantity = 7 }));
        }
    }

    [Fact]
    public async Task SaveRacingWithClose_NeverSlipsIntoClosedCount()
    {
        await SeedAsync(Invoice("2026-06-01", Line("A", 1, 10), Line("B", 1, 10, null)));
        var count = await CreateAsync();
        var (a, b) = (Named(count.Rows, "A").Single(), Named(count.Rows, "B").Single());

        await HoldingAsync(count.Id, "FOR UPDATE", db => db.StockCounts.Where(c => c.Id == count.Id).ExecuteUpdateAsync(s => s.SetProperty(c => c.ClosedAt, DateTime.UtcNow)),
            async release =>
            {
                var save = PatchAsync(count.Id, a.Id, new { quantity = 9 });
                await StillWaitingAsync(save);
                await release();
                await ConflictAsync("REM-CLOSED", save);
            });
        Assert.Null((await GetAsync(count.Id)).Rows.Single(r => r.Id == a.Id).Quantity);
        await OkAsync(_owner.PostAsync($"{Base}/{count.Id}/reopen", null));

        await HoldingAsync(count.Id, "FOR SHARE", db => db.StockCountRows.Where(r => r.Id == b.Id).ExecuteUpdateAsync(s => s.SetProperty(r => r.Quantity, 1m)),
            async release =>
            {
                var close = _owner.PostAsync($"{Base}/{count.Id}/close", null);
                await StillWaitingAsync(close);
                await release();
                await ConflictAsync("REM-UNIT-MISSING", close);
            });

        await PatchRowAsync(count, b, new { unit = "szt.", quantity = 1 });
        var saves = Enumerable.Range(1, 20).Select(i => PatchAsync(count.Id, a.Id, new { quantity = i })).ToList();
        var closing = _owner.PostAsync($"{Base}/{count.Id}/close", null);
        await Task.WhenAll(saves);
        Assert.Equal(HttpStatusCode.OK, (await closing).StatusCode);
        Assert.All(saves, s => Assert.Contains(s.Result.StatusCode, new[] { HttpStatusCode.OK, HttpStatusCode.Conflict }));
        Assert.Equal((await closing.Result.Content.ReadFromJsonAsync<StockCountResponse>())!.Total, (await GetAsync(count.Id)).Total);
    }

    [Fact]
    public async Task SaveRacingWithReloadOrBulk_KeepsTypedQuantity()
    {
        await SeedAsync(Invoice("2026-06-01", Enumerable.Range(0, 20).Select(i => Line($"Towar {i:D2}", 1, 10)).ToArray()));
        var count = await CreateAsync();

        var loads = Task.WhenAll(Enumerable.Range(0, 5).Select(i => LoadAsync(count.Id, 60 + i)));
        await Task.WhenAll(count.Rows.Take(10).Select(r => PatchRowAsync(count, r, new { quantity = 3 })));
        await loads;
        var after = await GetAsync(count.Id);
        Assert.Equal(count.Rows.Select(r => r.Id).Order(), after.Rows.Select(r => r.Id).Order());
        Assert.All(count.Rows.Take(10), r => Assert.Equal(3m, after.Rows.Single(x => x.Id == r.Id).Quantity));

        var typed = count.Rows[15];
        await HoldingAsync(count.Id, "FOR SHARE", db => db.StockCountRows.Where(r => r.Id == typed.Id).ExecuteUpdateAsync(s => s.SetProperty(r => r.Quantity, 5m)),
            async release =>
            {
                var bulk = _owner.PostAsJsonAsync($"{Base}/{count.Id}/rows/mark-gone", new { rowIds = count.Rows.Select(r => r.Id) });
                await StillWaitingAsync(bulk);
                await release();
                Assert.Equal(HttpStatusCode.NoContent, (await bulk).StatusCode);
            });
        after = await GetAsync(count.Id);
        Assert.Equal((5m, 0), (after.Rows.Single(r => r.Id == typed.Id).Quantity!.Value, after.UnmarkedCount));
        Assert.Equal(9, after.Rows.Count(r => r.Quantity == 0));
    }

    [Fact]
    public async Task AC20_CompanyDeletion_LeavesNoStockCountRows()
    {
        await SeedWorkedExampleAsync();
        var count = await CreateAsync(180);
        await CloseAsync(count.Id);
        Assert.True(await CountRowsAsync(count.Id) > 0);

        Assert.Equal(HttpStatusCode.NoContent, (await _owner.DeleteAsync($"/api/tenants/{_tenantId}")).StatusCode);

        Assert.Equal(0, await CountRowsAsync(count.Id));
    }

    [Fact]
    public async Task RowSaves_HaveOwnBudgetPerUser()
    {
        await SeedAsync(Invoice("2026-06-01", Line("A", 1, 10)));
        var count = await CreateAsync();
        using var client = _factory.CreateClient();
        client.SetBearerToken(await _fixture.GetAccessTokenAsync());
        client.DefaultRequestHeaders.Add("X-Forwarded-For", "203.0.113.10");
        var url = $"{Base}/{count.Id}/rows/{count.Rows[0].Id}";

        var accepted = 0;
        while (accepted < 300 && (await client.PatchAsJsonAsync(url, new { quantity = 1 })).StatusCode == HttpStatusCode.OK)
            accepted++;

        Assert.Equal(240, accepted);
        Assert.Equal(HttpStatusCode.OK, (await client.GetAsync($"{Base}/{count.Id}")).StatusCode);
    }

    [Fact]
    public async Task RetriedManualRow_IsStoredOnce()
    {
        var count = await CreateAsync();
        var body = new { id = Guid.NewGuid(), name = "Kawa", unit = "kg", quantity = 2, price = 10 };

        await AddRowAsync(count.Id, body);
        await AddRowAsync(count.Id, body);

        Assert.Equal(20.00m, (await GetAsync(count.Id)).Total);
    }

    [Fact]
    public async Task UnitChange_ClearsBoughtQuantity()
    {
        await SeedAsync(Invoice("2026-06-01", Line("A", 240, 240)));
        var count = await CreateAsync();

        Assert.Equal(240m, (await PatchRowAsync(count, count.Rows[0], new { unit = "SZT" })).BoughtQuantity);
        Assert.Null((await PatchRowAsync(count, count.Rows[0], new { unit = "karton" })).BoughtQuantity);
        Assert.Null((await LoadAsync(count.Id, 90)).Rows.Single().BoughtQuantity);
    }

    [Fact]
    public async Task Load1000Rows_TimeMeasured()
    {
        await SeedAsync(Enumerable.Range(0, 100)
            .Select(i => Invoice($"2026-06-{i % 28 + 1:D2}", Enumerable.Range(0, 50).Select(j => Line($"Towar {(i * 50 + j) % 1000:D4}", 2, 20)).ToArray()))
            .ToArray());
        await CreateAsync(1);

        var watch = Stopwatch.StartNew();
        var count = await CreateAsync();
        var create = watch.ElapsedMilliseconds;
        watch.Restart();
        await LoadAsync(count.Id, 90);
        var reload = watch.ElapsedMilliseconds;
        watch.Restart();
        await GetAsync(count.Id);
        var get = watch.ElapsedMilliseconds;
        watch.Restart();
        await PatchRowAsync(count, count.Rows[500], new { quantity = 1 });
        var patch = watch.ElapsedMilliseconds;

        _output.WriteLine($"1000 rows from 5000 lines: create {create} ms, reload {reload} ms, get {get} ms, patch {patch} ms");
        Assert.Equal((1000, 10000m), (count.Rows.Count, count.Rows.Sum(r => r.BoughtQuantity)!.Value));
        Assert.True(create < 15_000 && reload < 15_000, $"create {create} ms, reload {reload} ms");
    }

    private static InvoiceLine Line(string name, decimal quantity, decimal net, string? unit = "szt.") => new()
    {
        Name = name, Unit = unit, Quantity = quantity, AmountNet = net, AmountGross = Math.Round(net * 1.23m, 2), VatRate = "23",
    };

    private static InvoiceHeader Invoice(string issueDate, params InvoiceLine[] lines) => Invoice(issueDate, "Vat", lines);

    private static InvoiceHeader Invoice(string issueDate, string? type, params InvoiceLine[] lines)
    {
        for (var i = 0; i < lines.Length; i++)
            (lines[i].Id, lines[i].LineNumber) = (Guid.NewGuid(), i + 1);
        var date = DateOnly.Parse(issueDate).ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc);
        return new InvoiceHeader
        {
            Id = Guid.NewGuid(), KSeFInvoiceNumber = $"REMANENT-{Guid.NewGuid():N}", KSeFReferenceNumber = "REMANENT", InvoiceNumber = $"FV/{issueDate}",
            VendorName = "Dostawca Testowy", VendorNip = Supplier, Direction = InvoiceDirection.Received, InvoiceType = type,
            IssueDate = date, AcquisitionDate = date.AddHours(12), FirstSeenAt = date, LastUpdatedAt = date, NotifiedAt = date, Lines = lines,
        };
    }

    private Task SeedWorkedExampleAsync() => SeedAsync(
        Invoice("2026-06-10", Line("Kawa ziarnista 1 kg", 10, 620)), Invoice("2026-05-20", Line("Kawa ziarnista 1 kg", 5, 290)),
        Invoice("2026-03-15", Line("Kawa ziarnista 1 kg", 20, 900)), Invoice("2026-02-02", Line("Kawa ziarnista 1 kg", 10, 430)));

    private Task SeedAsync(params InvoiceHeader[] invoices) => WithDbAsync(db =>
    {
        foreach (var invoice in invoices)
            invoice.TenantId = _tenantId;
        db.InvoiceHeaders.AddRange(invoices);
        return db.SaveChangesAsync();
    });

    private static List<StockCountRowResponse> Named(IEnumerable<StockCountRowResponse> rows, string prefix) =>
        rows.Where(r => r.Name.StartsWith(prefix, StringComparison.OrdinalIgnoreCase)).ToList();

    private static (decimal, decimal) Valued(StockCountRowResponse row) => (row.Value!.Value, row.ValuationPrice!.Value);

    private static (int, int, decimal) Totals(StockCountResponse count) => (count.ItemCount, count.UnmarkedCount, count.Total);

    private async Task<StockCountResponse> CreateAsync(int days = 90, string basis = "Net", string date = "2026-06-30")
    {
        var response = await _owner.PostAsJsonAsync(Base, new { countDate = date, days, priceBasis = basis });
        Assert.True(response.StatusCode == HttpStatusCode.Created, await response.Content.ReadAsStringAsync());
        return (await response.Content.ReadFromJsonAsync<StockCountResponse>())!;
    }

    private async Task<StockCountResponse> GetAsync(Guid id) => (await _owner.GetFromJsonAsync<StockCountResponse>($"{Base}/{id}"))!;

    private async Task<List<StockCountListItemResponse>> ListAsync() => (await _owner.GetFromJsonAsync<List<StockCountListItemResponse>>(Base))!;

    private async Task<StockCountNoticesResponse> NoticesAsync(Guid id) => (await _owner.GetFromJsonAsync<StockCountNoticesResponse>($"{Base}/{id}/notices"))!;

    private async Task<List<TenantHistoryEventResponse>> HistoryAsync() =>
        (await _owner.GetFromJsonAsync<TenantHistoryPageResponse>($"/api/tenants/{_tenantId}/history"))!.Items.Where(e => e.Action.StartsWith("stockCount.", StringComparison.Ordinal)).ToList();

    private Task<StockCountResponse> LoadAsync(Guid id, int days) => OkAsync<StockCountResponse>(_owner.PostAsJsonAsync($"{Base}/{id}/load", new { days }));

    private Task<StockCountResponse> CloseAsync(Guid id) => OkAsync<StockCountResponse>(_owner.PostAsync($"{Base}/{id}/close", null));

    private Task<StockCountResponse> PatchCountAsync(Guid id, object body) => OkAsync<StockCountResponse>(_owner.PatchAsJsonAsync($"{Base}/{id}", body));

    private Task<HttpResponseMessage> PatchAsync(Guid id, Guid rowId, object body) => _owner.PatchAsJsonAsync($"{Base}/{id}/rows/{rowId}", body);

    private Task<StockCountRowResponse> PatchRowAsync(StockCountResponse count, StockCountRowResponse row, object body) =>
        OkAsync<StockCountRowResponse>(PatchAsync(count.Id, row.Id, body));

    private async Task PatchRowAsync(StockCountResponse count, StockCountRowResponse row, object body, HttpStatusCode expected) =>
        Assert.Equal(expected, (await PatchAsync(count.Id, row.Id, body)).StatusCode);

    private async Task<StockCountRowResponse> AddRowAsync(Guid id, object body)
    {
        var response = await _owner.PostAsJsonAsync($"{Base}/{id}/rows", body);
        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        return (await response.Content.ReadFromJsonAsync<StockCountRowResponse>())!;
    }

    private static async Task<HttpResponseMessage> OkAsync(Task<HttpResponseMessage> request)
    {
        var response = await request;
        Assert.True(response.StatusCode == HttpStatusCode.OK, $"{(int)response.StatusCode} {await response.Content.ReadAsStringAsync()}");
        return response;
    }

    private static async Task<T> OkAsync<T>(Task<HttpResponseMessage> request) => (await (await OkAsync(request)).Content.ReadFromJsonAsync<T>())!;

    private static async Task<string> ConflictAsync(string code, Task<HttpResponseMessage> request)
    {
        var response = await request;
        Assert.Equal(HttpStatusCode.Conflict, response.StatusCode);
        var body = await response.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(code, body.GetProperty("code").GetString());
        return body.GetProperty("message").GetString()!;
    }

    private static async Task InvalidAsync(string code, Task<HttpResponseMessage> request)
    {
        var response = await request;
        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Equal(code, Assert.Single((await response.Content.ReadFromJsonAsync<ValidationEnvelope>())!.Errors).Code);
    }

    private static async Task StillWaitingAsync(Task request) => Assert.NotSame(request, await Task.WhenAny(request, Task.Delay(500)));

    private Task HoldingAsync(Guid countId, string rowLock, Func<ApplicationDbContext, Task> change, Func<Func<Task>, Task> whileHeld) => WithDbAsync(async db =>
    {
        await using var transaction = await db.Database.BeginTransactionAsync();
        await db.Database.ExecuteSqlRawAsync($"""SELECT 1 FROM "StockCounts" WHERE "Id" = '{countId}' {rowLock}""");
        await change(db);
        await whileHeld(() => transaction.CommitAsync());
    });

    private async Task<string> HashAsync(params string[] tables)
    {
        var hashes = new List<string>();
        await WithDbAsync(async db =>
        {
            foreach (var table in tables)
                hashes.Add(await db.Database.SqlQueryRaw<string>(
                    $"""SELECT coalesce(md5(string_agg(to_jsonb(t)::text, ',' ORDER BY to_jsonb(t)::text)), 'empty') AS "Value" FROM "{table}" t""").SingleAsync());
        });
        Assert.DoesNotContain("empty", hashes);
        return string.Join(',', hashes);
    }

    private async Task<int> CountRowsAsync(Guid id)
    {
        var total = 0;
        await WithDbAsync(async db => total = await db.StockCounts.CountAsync(c => c.Id == id)
            + await db.StockCountRows.CountAsync(r => r.StockCountId == id) + await db.StockCountPurchases.CountAsync(p => p.StockCountId == id));
        return total;
    }

    private async Task<HttpClient> CreateEmployeeAsync()
    {
        var email = $"remanent-{Guid.NewGuid():N}@openksef.test";
        var userId = await _fixture.CreateUserAsync(email);
        await WithDbAsync(db =>
        {
            db.TenantMembers.Add(new TenantMember { TenantId = _tenantId, UserId = userId, Role = TenantRole.Employee, CreatedAt = DateTime.UtcNow });
            return db.SaveChangesAsync();
        });
        var client = _factory.CreateDefaultClient(new SpreadIps(() => Interlocked.Increment(ref _requests)));
        client.SetBearerToken(await _fixture.GetAccessTokenAsync(email));
        return client;
    }

    private async Task<Guid> CreateTenantAsync()
    {
        var response = await _owner.PostAsJsonAsync("/api/tenants", new { nip = TestNip.New(), displayName = "Remanent test" });
        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        return (await response.Content.ReadFromJsonAsync<TenantResponse>())!.Id;
    }

    private async Task WithDbAsync(Func<ApplicationDbContext, Task> action)
    {
        using var scope = _factory.Services.CreateScope();
        await action(scope.ServiceProvider.GetRequiredService<ApplicationDbContext>());
    }

    /// <summary>Keeps the per-IP global rate limit out of these tests.</summary>
    private sealed class SpreadIps(Func<int> next) : DelegatingHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            request.Headers.Add("X-Forwarded-For", $"203.0.113.{next() % 200 + 20}");
            return base.SendAsync(request, cancellationToken);
        }
    }
}
