using Microsoft.EntityFrameworkCore;
using OpenKSeF.Domain.Data;
using OpenKSeF.Domain.Entities;
using OpenKSeF.Domain.Enums;
using OpenKSeF.Domain.Invoicing;

namespace OpenKSeF.Domain.Services;

public sealed record StockCountSummary(StockCount Count, int ItemCount, int UnmarkedCount, decimal Total);

public sealed record StockCountView(StockCount Count, string Nip, IReadOnlyList<StockCountRow> Rows);

public sealed record StockCountNoticeInvoice(string KsefInvoiceNumber, string? InvoiceNumber, string SupplierName, DateTime IssueDate);

public sealed record StockCountNotices(
    DateOnly? OldestInvoiceDate,
    IReadOnlyList<StockCountNoticeInvoice> Corrections,
    IReadOnlyList<StockCountNoticeInvoice> NotLoaded,
    int NegativeLineCount,
    IReadOnlyList<StockCountNoticeInvoice> NegativeLineInvoices);

public sealed record StockCountRowInput(Guid? Id, string? Name, string? Unit, decimal? Quantity, decimal? Price, string? ThirdPartyOwner);

public readonly record struct Sent<T>(T Value);

/// <summary>Fields of one row the client sent; null = not sent, so the stored value stays.</summary>
public sealed class StockCountRowPatch
{
    public Sent<decimal?>? Quantity { get; set; }
    public Sent<string?>? Name { get; set; }
    public Sent<string?>? Unit { get; set; }
    public Sent<decimal?>? Price { get; set; }
    public Sent<decimal?>? MarketPrice { get; set; }
    public Sent<string?>? ThirdPartyOwner { get; set; }
}

/// <summary>Stocktakes (REQ-0059). Row saves share the lock on the count; load, close and other whole-count writes take it alone.</summary>
public sealed class StockCountService(ApplicationDbContext db, TimeProvider timeProvider)
{
    private const int MaxDays = 730;
    private const int MaxNameLength = 512;
    private const int MaxUnitLength = 256;
    private const int MaxRowIds = 10_000;
    private const decimal MaxQuantity = 999_999_999.999m;
    private const string Pln = "PLN";
    private const string AdvanceType = "Zal";
    private static readonly DateOnly MinCountDate = new(2000, 1, 1);
    private static readonly string[] CorrectionTypes = ["Kor", "KorZal", "KorRoz", "KorPef", "KorVatRr"];
    private static readonly string[] SkippedTypes = [.. CorrectionTypes, AdvanceType];

    public async Task<IReadOnlyList<StockCountSummary>> ListAsync(Guid tenantId, CancellationToken ct = default)
    {
        var counts = await db.StockCounts.AsNoTracking()
            .Where(c => c.TenantId == tenantId)
            .OrderByDescending(c => c.CountDate).ThenByDescending(c => c.CreatedAt)
            .Select(c => new { Count = c, Unmarked = db.StockCountRows.Count(r => r.StockCountId == c.Id && r.Quantity == null) })
            .ToListAsync(ct);
        var items = (await db.StockCountRows
                .Where(r => r.Quantity > 0 && db.StockCounts.Any(c => c.Id == r.StockCountId && c.TenantId == tenantId))
                .Select(r => new { r.StockCountId, r.Quantity, r.Price, r.MarketPrice })
                .ToListAsync(ct))
            .ToLookup(r => r.StockCountId, r => StockCountRules.Value(r.Quantity, r.Price, r.MarketPrice));

        return counts.Select(c => new StockCountSummary(c.Count, items[c.Count.Id].Count(), c.Unmarked, items[c.Count.Id].Sum() ?? 0)).ToList();
    }

    public async Task<StockCountView?> GetAsync(Guid tenantId, Guid id, CancellationToken ct = default)
    {
        var found = await db.StockCounts.AsNoTracking()
            .Where(c => c.Id == id && c.TenantId == tenantId)
            .Select(c => new { Count = c, Nip = db.Tenants.Where(t => t.Id == tenantId).Select(t => t.Nip).Single() })
            .SingleOrDefaultAsync(ct);
        if (found is null)
            return null;

        var rows = await db.StockCountRows.AsNoTracking()
            .Where(r => r.StockCountId == id)
            .OrderBy(r => r.GroupKey).ThenByDescending(r => r.LastPurchaseOn).ThenBy(r => r.CreatedAt).ThenBy(r => r.Id)
            .ToListAsync(ct);
        return new StockCountView(found.Count, found.Nip, rows);
    }

    public Task<DateOnly?> CountDateAsync(Guid tenantId, Guid id, CancellationToken ct = default) =>
        db.StockCounts.Where(c => c.Id == id && c.TenantId == tenantId).Select(c => (DateOnly?)c.CountDate).SingleOrDefaultAsync(ct);

    public async Task<Guid> CreateAsync(Guid tenantId, DateOnly? countDate, int? days, string? priceBasis, CancellationToken ct = default)
    {
        var errors = new List<InvoiceCheck>();
        if (countDate is not { } date || date < MinCountDate || date > IssuedInvoice.PolandDate(timeProvider.GetUtcNow()))
            errors.Add(new("REM-VAL-DATE", "countDate", "Podaj datę spisu od 2000-01-01 do dzisiaj."));
        CheckDays(days, errors);
        var basis = ParseBasis(priceBasis, errors);
        ThrowIfAny(errors);

        var legalName = await db.SellerProfiles.Where(p => p.TenantId == tenantId).Select(p => p.LegalName).SingleOrDefaultAsync(ct);
        var displayName = await db.Tenants.Where(t => t.Id == tenantId).Select(t => t.DisplayName).SingleOrDefaultAsync(ct);
        var count = new StockCount
        {
            Id = Guid.NewGuid(),
            TenantId = tenantId,
            CountDate = countDate!.Value,
            Days = days!.Value,
            PriceBasis = basis!.Value,
            CompanyName = (string.IsNullOrWhiteSpace(legalName) ? displayName : legalName)?.Trim() ?? "",
            CreatedAt = Now,
        };

        await using var transaction = await db.Database.BeginTransactionAsync(ct);
        db.StockCounts.Add(count);
        await LoadPurchasesAsync(count, ct);
        await db.SaveChangesAsync(ct);
        await transaction.CommitAsync(ct);
        return count.Id;
    }

    public async Task<bool> UpdateAsync(Guid tenantId, Guid id, string? priceBasis, string? companyName, CancellationToken ct = default)
    {
        await using var transaction = await db.Database.BeginTransactionAsync(ct);
        if (await LockDraftAsync(tenantId, id, ct) is not { } count)
            return false;

        var errors = new List<InvoiceCheck>();
        var basis = priceBasis is null ? count.PriceBasis : ParseBasis(priceBasis, errors);
        if (companyName is not null)
            count.CompanyName = Text(companyName, MaxNameLength, "REM-VAL-COMPANY", "companyName", "Podaj nazwę firmy, najwyżej 512 znaków.", errors);
        ThrowIfAny(errors);

        if (basis != count.PriceBasis)
        {
            count.PriceBasis = basis!.Value;
            await RepriceAsync(count, ct);
        }

        await db.SaveChangesAsync(ct);
        await transaction.CommitAsync(ct);
        return true;
    }

    public async Task<bool> LoadAsync(Guid tenantId, Guid id, int? days, CancellationToken ct = default)
    {
        await using var transaction = await db.Database.BeginTransactionAsync(ct);
        if (await LockDraftAsync(tenantId, id, ct) is not { } count)
            return false;

        var errors = new List<InvoiceCheck>();
        CheckDays(days, errors);
        ThrowIfAny(errors);

        count.Days = days!.Value;
        await LoadPurchasesAsync(count, ct);
        await db.SaveChangesAsync(ct);
        await transaction.CommitAsync(ct);
        return true;
    }

    public async Task<bool> CloseAsync(Guid tenantId, Guid id, CancellationToken ct = default)
    {
        await using var transaction = await db.Database.BeginTransactionAsync(ct);
        if (await LockDraftAsync(tenantId, id, ct) is not { } count)
            return false;

        var inStock = db.StockCountRows.Where(r => r.StockCountId == id && r.Quantity > 0);
        var withoutUnit = await inStock.CountAsync(r => r.Unit == null || r.Unit == "", ct);
        var withoutPrice = await inStock.CountAsync(r => r.ThirdPartyOwner == null && r.Price == null, ct);
        var missing = new List<(string Code, string Text)>();
        if (withoutUnit > 0)
            missing.Add(("REM-UNIT-MISSING", $"pozycje bez jednostki miary: {withoutUnit}"));
        if (withoutPrice > 0)
            missing.Add(("REM-PRICE-MISSING", $"pozycje bez ceny: {withoutPrice}"));
        if (string.IsNullOrWhiteSpace(count.CompanyName))
            missing.Add(("REM-COMPANY-MISSING", "brak nazwy firmy"));
        if (missing.Count > 0)
            throw new InvoiceStateException($"Nie można zamknąć remanentu: {string.Join(", ", missing.Select(m => m.Text))}.", missing[0].Code);

        count.ClosedAt = Now;
        await db.SaveChangesAsync(ct);
        await transaction.CommitAsync(ct);
        return true;
    }

    public async Task<bool> ReopenAsync(Guid tenantId, Guid id, CancellationToken ct = default)
    {
        await using var transaction = await db.Database.BeginTransactionAsync(ct);
        if (await LockAsync(tenantId, id, ct) is not { } count)
            return false;
        if (count.ClosedAt is null)
            throw new InvoiceStateException("Remanent nie jest zamknięty.", "REM-NOT-CLOSED");

        count.ClosedAt = null;
        await db.SaveChangesAsync(ct);
        await transaction.CommitAsync(ct);
        return true;
    }

    public async Task<bool> DeleteAsync(Guid tenantId, Guid id, CancellationToken ct = default)
    {
        await using var transaction = await db.Database.BeginTransactionAsync(ct);
        if (await LockDraftAsync(tenantId, id, ct) is not { } count)
            return false;

        db.StockCounts.Remove(count);
        await db.SaveChangesAsync(ct);
        await transaction.CommitAsync(ct);
        return true;
    }

    public async Task<StockCountRow?> AddRowAsync(Guid tenantId, Guid id, StockCountRowInput input, CancellationToken ct = default)
    {
        await using var transaction = await db.Database.BeginTransactionAsync(ct);
        if (await LockDraftSharedAsync(tenantId, id, ct) is null)
            return null;
        if (await db.StockCountRows.AsNoTracking().SingleOrDefaultAsync(r => r.Id == input.Id && r.StockCountId == id && r.GroupKey == null, ct) is { } saved)
            return saved;

        var errors = new List<InvoiceCheck>();
        var owner = input.ThirdPartyOwner is null ? null : Owner(input.ThirdPartyOwner, errors);
        if (input.Quantity is null or 0)
            errors.Add(new("REM-VAL-QTY", "quantity", "Podaj ilość większą od 0."));
        else
            CheckQuantity(input.Quantity, errors);
        CheckPrice(input.Price, owner is not null, errors);
        var row = new StockCountRow
        {
            Id = input.Id ?? Guid.NewGuid(),
            StockCountId = id,
            Name = Name(input.Name, errors),
            Unit = Unit(input.Unit, errors),
            Quantity = input.Quantity,
            Price = input.Price == 0 ? null : input.Price,
            PriceTyped = true,
            ThirdPartyOwner = owner,
            Currency = Pln,
            CreatedAt = Now,
        };
        ThrowIfAny(errors);

        db.StockCountRows.Add(row);
        await db.SaveChangesAsync(ct);
        await transaction.CommitAsync(ct);
        return row;
    }

    public async Task<StockCountRow?> UpdateRowAsync(Guid tenantId, Guid id, Guid rowId, StockCountRowPatch patch, CancellationToken ct = default)
    {
        await using var transaction = await db.Database.BeginTransactionAsync(ct);
        if (await LockDraftSharedAsync(tenantId, id, ct) is null)
            return null;
        var row = (await db.StockCountRows
            .FromSql($"""SELECT * FROM "StockCountRows" WHERE "Id" = {rowId} AND "StockCountId" = {id} FOR UPDATE""")
            .ToListAsync(ct)).SingleOrDefault();
        if (row is null)
            return null;

        Apply(row, patch);
        await db.SaveChangesAsync(ct);
        await transaction.CommitAsync(ct);
        return row;
    }

    public async Task<bool> MarkGoneAsync(Guid tenantId, Guid id, IReadOnlyList<Guid>? rowIds, CancellationToken ct = default)
    {
        await using var transaction = await db.Database.BeginTransactionAsync(ct);
        if (await LockDraftAsync(tenantId, id, ct) is null)
            return false;
        if (rowIds is not { Count: > 0 and <= MaxRowIds })
            throw new InvoiceValidationException([new("REM-VAL-ROWS", "rowIds", "Podaj od 1 do 10 000 pozycji.")]);

        await db.StockCountRows
            .Where(r => r.StockCountId == id && rowIds.Contains(r.Id) && r.Quantity == null)
            .ExecuteUpdateAsync(s => s.SetProperty(r => r.Quantity, 0m), ct);
        await transaction.CommitAsync(ct);
        return true;
    }

    public async Task<(StockCountRow Row, PriceBasis Basis, IReadOnlyList<StockCountPurchase> Purchases)?> PurchasesAsync(
        Guid tenantId, Guid id, Guid rowId, CancellationToken ct = default)
    {
        var found = await (
            from c in db.StockCounts.AsNoTracking()
            join r in db.StockCountRows.AsNoTracking() on c.Id equals r.StockCountId
            where c.Id == id && c.TenantId == tenantId && r.Id == rowId
            select new { Row = r, c.PriceBasis }).SingleOrDefaultAsync(ct);
        if (found is null)
            return null;

        var purchases = await db.StockCountPurchases.AsNoTracking().Where(p => p.RowId == rowId).ToListAsync(ct);
        return (found.Row, found.PriceBasis, purchases.OrderByDescending(StockCountRules.Age).ToList());
    }

    public async Task<StockCountNotices?> NoticesAsync(Guid tenantId, Guid id, CancellationToken ct = default)
    {
        var count = await db.StockCounts.AsNoTracking().SingleOrDefaultAsync(c => c.Id == id && c.TenantId == tenantId, ct);
        if (count is null)
            return null;

        var oldest = await db.InvoiceHeaders
            .Where(h => h.TenantId == tenantId && h.Direction == InvoiceDirection.Received)
            .MinAsync(h => (DateTime?)h.IssueDate, ct);
        var invoices = Invoices(count);
        var negative = Loaded(invoices).SelectMany(h => h.Lines)
            .Where(l => l.Quantity < 0 || l.AmountNet < 0 || l.AmountGross < 0 || l.UnitPriceNet < 0 || l.UnitPriceGross < 0);

        return new StockCountNotices(
            oldest is { } first && PeriodStart(count) < DateOnly.FromDateTime(first) ? DateOnly.FromDateTime(first) : null,
            await NoticeAsync(invoices.Where(h => CorrectionTypes.Contains(h.InvoiceType)), ct),
            await NoticeAsync(invoices.Where(h => h.InvoiceType == AdvanceType
                || ((h.InvoiceType == null || !CorrectionTypes.Contains(h.InvoiceType))
                    && (!h.Lines.Any() || h.Lines.Any(l => l.Name == null || l.Name.Trim() == "")))), ct),
            await negative.CountAsync(ct),
            await NoticeAsync(Loaded(invoices).Where(h => h.Lines.Any(l => l.Quantity < 0 || l.AmountNet < 0 || l.AmountGross < 0 || l.UnitPriceNet < 0 || l.UnitPriceGross < 0)), ct));
    }

    private DateTime Now => timeProvider.GetUtcNow().UtcDateTime;

    private static DateOnly PeriodStart(StockCount count) => count.CountDate.AddDays(-count.Days);

    private IQueryable<InvoiceHeader> Invoices(StockCount count)
    {
        var start = PeriodStart(count).ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc);
        var end = count.CountDate.AddDays(1).ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc);
        return db.InvoiceHeaders.AsNoTracking()
            .Where(h => h.TenantId == count.TenantId && h.Direction == InvoiceDirection.Received && h.IssueDate >= start && h.IssueDate < end);
    }

    private static IQueryable<InvoiceHeader> Loaded(IQueryable<InvoiceHeader> invoices) =>
        invoices.Where(h => h.InvoiceType == null || !SkippedTypes.Contains(h.InvoiceType));

    private static Task<List<StockCountNoticeInvoice>> NoticeAsync(IQueryable<InvoiceHeader> invoices, CancellationToken ct) =>
        invoices.OrderByDescending(h => h.IssueDate).ThenBy(h => h.KSeFInvoiceNumber)
            .Select(h => new StockCountNoticeInvoice(h.KSeFInvoiceNumber, h.InvoiceNumber, h.VendorName, h.IssueDate))
            .ToListAsync(ct);

    private async Task<StockCount?> LockAsync(Guid tenantId, Guid id, CancellationToken ct) =>
        (await db.StockCounts
            .FromSql($"""SELECT * FROM "StockCounts" WHERE "Id" = {id} AND "TenantId" = {tenantId} FOR UPDATE""")
            .ToListAsync(ct)).SingleOrDefault();

    private async Task<StockCount?> LockDraftAsync(Guid tenantId, Guid id, CancellationToken ct) =>
        Draft(await LockAsync(tenantId, id, ct));

    // Shared, so people editing different rows do not wait for each other; never write the count under it (upgrade deadlock).
    private async Task<StockCount?> LockDraftSharedAsync(Guid tenantId, Guid id, CancellationToken ct) =>
        Draft((await db.StockCounts
            .FromSql($"""SELECT * FROM "StockCounts" WHERE "Id" = {id} AND "TenantId" = {tenantId} FOR SHARE""")
            .ToListAsync(ct)).SingleOrDefault());

    private static StockCount? Draft(StockCount? count) => count?.ClosedAt is null
        ? count
        : throw new InvoiceStateException("Remanent jest zamknięty. Otwórz go ponownie, aby wprowadzić zmiany.", "REM-CLOSED");

    private async Task LoadPurchasesAsync(StockCount count, CancellationToken ct)
    {
        var rows = await db.StockCountRows.Where(r => r.StockCountId == count.Id).ToListAsync(ct);
        var purchases = await db.StockCountPurchases.AsNoTracking().Where(p => p.StockCountId == count.Id).ToListAsync(ct);
        var known = purchases.Select(p => p.InvoiceLineId).ToHashSet();
        var kept = rows.Where(r => r.GroupKey is null || r.Quantity is not null || r.Edited).ToList();
        var keptIds = kept.Select(r => r.Id).ToHashSet();
        var keptPurchases = purchases.Where(p => keptIds.Contains(p.RowId)).ToList();
        var taken = keptPurchases.Select(p => p.InvoiceLineId).ToHashSet();
        var newestOfRow = purchases.GroupBy(p => p.RowId).ToDictionary(g => g.Key, g => g.MaxBy(StockCountRules.Age)!.InvoiceLineId);
        var replaceable = rows.Except(kept).ToDictionary(r => newestOfRow[r.Id]);

        await db.StockCountPurchases.Where(p => p.StockCountId == count.Id && !keptIds.Contains(p.RowId)).ExecuteDeleteAsync(ct);

        var keptPurchasesOf = keptPurchases.ToLookup(p => p.RowId);
        var keptRows = kept.Where(r => r.GroupKey is not null)
            .Select(r => (Row: r, Purchases: keptPurchasesOf[r.Id].OrderByDescending(StockCountRules.Age).ToList())).ToList();
        var keptOfProduct = keptRows.SelectMany(r => r.Purchases, (r, p) => (r.Row.GroupKey, Purchase: p)).ToLookup(p => p.GroupKey, p => p.Purchase);

        var lines = (await SourceLinesAsync(count, ct)).Where(l => !taken.Contains(l.Line.Id)).ToList();
        var loaded = new List<(StockCountRow Row, List<StockCountPurchase> Purchases)>();
        foreach (var product in lines.GroupBy(l => StockCountRules.GroupKey(l.Line.Name!, l.Line.Unit, l.Currency)))
        {
            var lineOf = product.ToDictionary(l => l.Line.Id);
            // Kept purchases take part in the split, so marking a row never changes how the rest is divided.
            foreach (var group in StockCountRules.Split(product.Select(l => Purchase(count.Id, l)).Concat(keptOfProduct[product.Key]), count.PriceBasis))
            {
                var split = group.Where(p => !taken.Contains(p.InvoiceLineId)).ToList();
                if (split.Count == 0)
                    continue;

                var row = split.Select(p => replaceable.GetValueOrDefault(p.InvoiceLineId)).FirstOrDefault(r => r is not null);
                if (row is null)
                {
                    row = new StockCountRow { Id = Guid.NewGuid(), StockCountId = count.Id, Name = "", Currency = "", CreatedAt = Now };
                    db.StockCountRows.Add(row);
                }

                Fill(row, product.Key, lineOf[split[0].InvoiceLineId], split, count.PriceBasis);
                split.ForEach(p => p.RowId = row.Id);
                loaded.Add((row, split));
            }
        }

        db.StockCountRows.RemoveRange(replaceable.Values.Except(loaded.Select(l => l.Row)));
        db.StockCountPurchases.AddRange(loaded.SelectMany(l => l.Purchases));

        loaded.AddRange(keptRows);
        await AnnotateAsync(count, loaded, keptIds, known, ct);
    }

    private sealed record SourceLine(
        InvoiceLine Line, DateTime IssueDate, DateTime? AcquiredAt, string InvoiceNumber, string SupplierName, string SupplierNip, string Currency);

    private async Task<List<SourceLine>> SourceLinesAsync(StockCount count, CancellationToken ct) =>
        (await Loaded(Invoices(count))
            .SelectMany(h => h.Lines, (h, l) => new SourceLine(
                l, h.IssueDate, h.AcquisitionDate, string.IsNullOrEmpty(h.InvoiceNumber) ? h.KSeFInvoiceNumber : h.InvoiceNumber, h.VendorName, h.VendorNip, h.Currency))
            .ToListAsync(ct))
        .Where(l => !string.IsNullOrWhiteSpace(l.Line.Name)
            && !(l.Line.Quantity < 0 || l.Line.AmountNet < 0 || l.Line.AmountGross < 0 || l.Line.UnitPriceNet < 0 || l.Line.UnitPriceGross < 0))
        .ToList();

    private static StockCountPurchase Purchase(Guid countId, SourceLine source) => new()
    {
        StockCountId = countId,
        InvoiceLineId = source.Line.Id,
        IssueDate = DateOnly.FromDateTime(source.IssueDate),
        AcquiredAt = source.AcquiredAt,
        LineNumber = source.Line.LineNumber,
        InvoiceNumber = source.InvoiceNumber,
        SupplierName = source.SupplierName,
        SupplierNip = source.SupplierNip,
        Quantity = source.Line.Quantity,
        PriceNet = StockCountRules.UnitPrice(source.Line, PriceBasis.Net),
        PriceGross = StockCountRules.UnitPrice(source.Line, PriceBasis.Gross),
    };

    private static void Fill(StockCountRow row, string groupKey, SourceLine newest, List<StockCountPurchase> purchases, PriceBasis basis)
    {
        row.GroupKey = groupKey;
        row.Name = newest.Line.Name!.Trim();
        row.Unit = string.IsNullOrWhiteSpace(newest.Line.Unit) ? null : newest.Line.Unit.Trim();
        row.Currency = newest.Currency;
        row.BoughtQuantity = purchases.Any(p => p.Quantity is not null) ? purchases.Sum(p => p.Quantity) : null;
        row.LastPurchaseOn = purchases[0].IssueDate;
        row.SupplierName = newest.SupplierName;
        row.NewerPrice = null;
        SetSourcePrice(row, purchases, basis);
    }

    private static void SetSourcePrice(StockCountRow row, IEnumerable<StockCountPurchase> purchases, PriceBasis basis)
    {
        row.SourcePrice = StockCountRules.NewestPrice(purchases, basis);
        if (!row.PriceTyped)
            row.Price = row.Currency == Pln && row.SourcePrice is { } price ? StockCountRules.Round(price) : null;
    }

    private async Task AnnotateAsync(
        StockCount count, List<(StockCountRow Row, List<StockCountPurchase> Purchases)> rows, HashSet<Guid> keptIds, HashSet<Guid> known, CancellationToken ct)
    {
        var corrected = (await Invoices(count).Where(h => CorrectionTypes.Contains(h.InvoiceType))
                .SelectMany(h => h.Lines, (h, l) => new { h.VendorNip, l.Name })
                .Where(l => l.Name != null)
                .Distinct()
                .ToListAsync(ct))
            .Select(l => (l.VendorNip, StockCountRules.NormalizeName(l.Name!)))
            .ToHashSet();

        foreach (var product in rows.GroupBy(r => r.Row.GroupKey!))
        {
            var name = StockCountRules.KeyName(product.Key);
            var all = product.SelectMany(r => r.Purchases).ToList();
            var jump = product.Skip(1).Any() && StockCountRules.Split(all, count.PriceBasis).Count > 1;
            foreach (var (row, purchases) in product)
            {
                row.CorrectionHint = purchases.Any(p => corrected.Contains((p.SupplierNip, name)));
                row.PriceJump = jump && row.SourcePrice is not null;
                if (keptIds.Contains(row.Id))
                {
                    var newer = all.Where(p => StockCountRules.IsNewer(p, purchases[0])).ToList();
                    var brought = newer.Any(p => !known.Contains(p.InvoiceLineId) && StockCountRules.UsablePrice(p, count.PriceBasis) is not null);
                    row.NewerPrice = brought || row.NewerPrice is not null ? StockCountRules.NewestPrice(newer, count.PriceBasis) : null;
                }
            }
        }
    }

    private async Task RepriceAsync(StockCount count, CancellationToken ct)
    {
        var rows = await db.StockCountRows.Where(r => r.StockCountId == count.Id && r.GroupKey != null).ToListAsync(ct);
        var purchasesOf = (await db.StockCountPurchases.AsNoTracking().Where(p => p.StockCountId == count.Id).ToListAsync(ct)).ToLookup(p => p.RowId);
        foreach (var product in rows.GroupBy(r => r.GroupKey))
        {
            var all = product.SelectMany(r => purchasesOf[r.Id]).ToList();
            foreach (var row in product)
            {
                SetSourcePrice(row, purchasesOf[row.Id], count.PriceBasis);
                if (row.NewerPrice is not null)
                {
                    var newest = purchasesOf[row.Id].MaxBy(StockCountRules.Age)!;
                    row.NewerPrice = StockCountRules.NewestPrice(all.Where(p => StockCountRules.IsNewer(p, newest)), count.PriceBasis);
                }
            }
        }
    }

    private static void Apply(StockCountRow row, StockCountRowPatch patch)
    {
        var errors = new List<InvoiceCheck>();
        if (patch.Quantity is { } quantity)
        {
            CheckQuantity(quantity.Value, errors);
            row.Quantity = quantity.Value;
        }

        if (patch.Name is { } name)
        {
            row.Name = Name(name.Value, errors);
            row.Edited = true;
        }

        if (patch.Unit is { } unit)
        {
            var before = StockCountRules.NormalizeUnit(row.Unit);
            row.Unit = Unit(unit.Value, errors);
            row.Edited = true;
            if (before.Length > 0 && before != StockCountRules.NormalizeUnit(row.Unit))
            {
                row.Price = null;
                row.PriceTyped = true;
                row.MarketPrice = null;
                row.BoughtQuantity = null;
                row.NewerPrice = null;
            }
        }

        if (patch.Price is { } price)
        {
            CheckPrice(price.Value, row.ThirdPartyOwner is not null, errors);
            row.Price = price.Value == 0 ? null : price.Value;
            row.PriceTyped = true;
            row.Edited = true;
        }

        if (patch.MarketPrice is { } market)
        {
            if (market.Value is { } value && (value <= 0 || HasMoreDecimals(value, 2) || row.Price is null || value >= row.Price))
                errors.Add(new("REM-VAL-MARKET", "marketPrice", "Cena rynkowa musi być większa od 0 i niższa od ceny zakupu, najwyżej 2 miejsca po przecinku."));
            row.MarketPrice = market.Value;
            row.Edited = true;
        }

        if (patch.ThirdPartyOwner is { } owner)
        {
            if (row.ThirdPartyOwner is null)
                errors.Add(new("REM-VAL-OWNER", "thirdPartyOwner", "Właściciela można podać tylko dla towaru obcego."));
            else
                row.ThirdPartyOwner = Owner(owner.Value, errors);
        }

        ThrowIfAny(errors);
    }

    private static string Name(string? name, List<InvoiceCheck> errors) =>
        Text(name, MaxNameLength, "REM-VAL-NAME", "name", "Podaj nazwę, najwyżej 512 znaków.", errors);

    private static string Unit(string? unit, List<InvoiceCheck> errors) =>
        Text(unit, MaxUnitLength, "REM-VAL-UNIT", "unit", "Podaj jednostkę miary, najwyżej 256 znaków.", errors);

    private static string Owner(string? owner, List<InvoiceCheck> errors) =>
        Text(owner, MaxNameLength, "REM-VAL-OWNER", "thirdPartyOwner", "Podaj właściciela towaru, najwyżej 512 znaków.", errors);

    private static string Text(string? value, int maxLength, string code, string field, string message, List<InvoiceCheck> errors)
    {
        var text = value?.Trim() ?? "";
        if (text.Length == 0 || text.Length > maxLength)
            errors.Add(new(code, field, message));
        return text;
    }

    private static void CheckQuantity(decimal? quantity, List<InvoiceCheck> errors)
    {
        if (quantity is { } value && (value is < 0 or > MaxQuantity || HasMoreDecimals(value, 3)))
            errors.Add(new("REM-VAL-QTY", "quantity", "Podaj ilość od 0 do 999 999 999,999, najwyżej 3 miejsca po przecinku."));
    }

    private static void CheckPrice(decimal? price, bool thirdParty, List<InvoiceCheck> errors)
    {
        if (thirdParty && price is not null)
            errors.Add(new("REM-VAL-PRICE", "price", "Towar obcy nie ma ceny."));
        else if (price is { } value && (value is < 0 or > StockCountRules.MaxPrice || HasMoreDecimals(value, 2)))
            errors.Add(new("REM-VAL-PRICE", "price", "Podaj cenę od 0 do 999 999 999,99, najwyżej 2 miejsca po przecinku."));
    }

    private static bool HasMoreDecimals(decimal value, int decimals) => Math.Round(value, decimals) != value;

    private static void CheckDays(int? days, List<InvoiceCheck> errors)
    {
        if (days is null or < 1 or > MaxDays)
            errors.Add(new("REM-VAL-DAYS", "days", "Podaj liczbę dni od 1 do 730."));
    }

    private static PriceBasis? ParseBasis(string? basis, List<InvoiceCheck> errors)
    {
        switch (basis)
        {
            case nameof(PriceBasis.Net): return PriceBasis.Net;
            case nameof(PriceBasis.Gross): return PriceBasis.Gross;
            default:
                errors.Add(new("REM-VAL-BASIS", "priceBasis", "Wybierz ceny netto albo brutto."));
                return null;
        }
    }

    private static void ThrowIfAny(List<InvoiceCheck> errors)
    {
        if (errors.Count > 0)
            throw new InvoiceValidationException(errors);
    }
}
