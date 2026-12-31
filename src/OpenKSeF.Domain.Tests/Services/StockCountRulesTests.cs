using OpenKSeF.Domain.Entities;
using OpenKSeF.Domain.Services;

namespace OpenKSeF.Domain.Tests.Services;

public class StockCountRulesTests
{
    private static StockCountPurchase Purchase(string date, decimal? price, decimal? quantity = 1, int line = 1, string? acquired = null) => new()
    {
        InvoiceLineId = Guid.NewGuid(), InvoiceNumber = "FV/1", SupplierName = "Dostawca", SupplierNip = "1111111111",
        IssueDate = DateOnly.Parse(date), LineNumber = line, Quantity = quantity, PriceNet = price,
        AcquiredAt = acquired is null ? null : DateTime.Parse(acquired),
    };

    private static decimal?[][] Prices(params StockCountPurchase[] purchases) =>
        StockCountRules.Split(purchases, PriceBasis.Net).Select(r => r.Select(p => p.PriceNet).ToArray()).ToArray();

    [Fact]
    public void WorkedExample_TwoRows_676()
    {
        StockCountPurchase[] purchases =
        [
            Purchase("2026-08-02", 430m / 10, 10), Purchase("2026-11-20", 290m / 5, 5),
            Purchase("2026-12-10", 620m / 10, 10), Purchase("2026-09-15", 900m / 20, 20),
        ];

        var rows = StockCountRules.Split(purchases, PriceBasis.Net);

        Assert.Equal([15m, 30m], rows.Select(r => r.Sum(p => p.Quantity)!.Value));
        var prices = rows.Select(r => StockCountRules.NewestPrice(r, PriceBasis.Net)).ToList();
        Assert.Equal([62m, 45m], prices);
        Assert.Equal(676.00m, StockCountRules.Value(8, prices[0], null) + StockCountRules.Value(4, prices[1], null));
    }

    [Theory]
    [InlineData("80.00", 1)]
    [InlineData("79.99", 2)]
    [InlineData("120.00", 1)]
    [InlineData("120.01", 2)]
    public void Split_TwentyPercentLimit(string older, int rows) =>
        Assert.Equal(rows, Prices(Purchase("2026-06-02", 100m), Purchase("2026-06-01", decimal.Parse(older, System.Globalization.CultureInfo.InvariantCulture))).Length);

    [Fact]
    public void Split_ExactlyTwentyPercentWithDivisionRemainder_StaysTogether() =>
        Assert.Single(Prices(Purchase("2026-06-02", 100m / 3), Purchase("2026-06-01", 80m / 3)));

    [Fact]
    public void Split_FreeOrUnpricedPurchasesJoinFirstRow_AndOpenNone() =>
        Assert.Equal([[0m, 12m, null], [50m]],
            Prices(Purchase("2026-06-04", 0m), Purchase("2026-06-03", 12m), Purchase("2026-06-02", 50m), Purchase("2026-06-01", null)));

    [Fact]
    public void Split_AC34_SlowDrift_OneRowAtNewestPrice() =>
        Assert.Equal([[130m, 118m, 107m, 97m, 88m]],
            Prices(Purchase("2026-06-05", 130m), Purchase("2026-06-04", 118m), Purchase("2026-06-03", 107m), Purchase("2026-06-02", 97m), Purchase("2026-06-01", 88m)));

    [Fact]
    public void Split_AC35_Promotion_ReturnsToFirstRow() =>
        Assert.Equal([[100m, 102m], [70m]], Prices(Purchase("2026-06-03", 100m), Purchase("2026-06-02", 70m), Purchase("2026-06-01", 102m)));

    [Fact]
    public void Split_UnpricedPurchase_DoesNotChangeTheReference() =>
        Assert.Equal([[100m, 0m, 85m, null, 70m]],
            Prices(Purchase("2026-06-05", 100m), Purchase("2026-06-04", 0m), Purchase("2026-06-03", 85m), Purchase("2026-06-02", null), Purchase("2026-06-01", 70m)));

    [Fact]
    public void Split_NothingPriced_OneRow() =>
        Assert.Single(Prices(Purchase("2026-06-02", null), Purchase("2026-06-01", 0.004m)));

    [Fact]
    public void Split_Ties_LaterAcquisitionThenHigherLine_MissingAcquisitionLast()
    {
        var order = Prices(
            Purchase("2026-06-01", 10.1m, line: 9), Purchase("2026-06-01", 10.2m, line: 1, acquired: "2026-06-02"),
            Purchase("2026-06-01", 10.3m, line: 2, acquired: "2026-06-02"), Purchase("2026-06-01", 10.4m, line: 1, acquired: "2026-06-03"));

        Assert.Equal([10.4m, 10.3m, 10.2m, 10.1m], Assert.Single(order));
    }

    [Theory]
    [InlineData("Kawa  Ziarnista", "szt", "kawa ziarnista", "SZT.", true)]
    [InlineData(" Kawa\u00a0ziarnista ", "szt.", "KAWA ZIARNISTA", " szt ", true)]
    [InlineData("Kawa", null, "kawa", "", true)]
    [InlineData("Kawa", "kg", "Kawa", "szt.", false)]
    [InlineData("Żółty ser", "kg", "żółty SER", "KG", true)]
    public void GroupKey_NormalisesNameAndUnit(string name, string? unit, string otherName, string? otherUnit, bool same) =>
        Assert.Equal(same, StockCountRules.GroupKey(name, unit, "PLN") == StockCountRules.GroupKey(otherName, otherUnit, "PLN"));

    [Fact]
    public void GroupKey_CurrencySeparates_AndNameIsReadable()
    {
        Assert.NotEqual(StockCountRules.GroupKey("Kawa", "kg", "PLN"), StockCountRules.GroupKey("Kawa", "kg", "EUR"));
        Assert.Equal("KAWA MIELONA", StockCountRules.KeyName(StockCountRules.GroupKey("Kawa  mielona", "kg", "PLN")));
    }

    public static TheoryData<InvoiceLine, double?, double?> Lines() => new()
    {
        { new() { Quantity = 10, UnitPriceNet = 10, UnitPriceGross = 12.3m, AmountNet = 90, AmountGross = 110.7m, VatRate = "23" }, 9, 11.07 },
        { new() { Quantity = 1, UnitPriceNet = 100, UnitPriceGross = 123, AmountNet = 100, AmountGross = 123, VatRate = "23" }, 100, 123 },
        { new() { Quantity = 2, UnitPriceGross = 123, AmountGross = 246, VatRate = "23" }, 100, 123 },
        { new() { UnitPriceGross = 123, VatRate = "23" }, 100, 123 },
        { new() { Quantity = 2, AmountNet = 20, AmountGross = 20, VatRate = "zw" }, 10, 10 },
        { new() { Quantity = 2, AmountNet = 20, AmountGross = 20, VatRate = "np I" }, 10, 10 },
        { new() { Quantity = 2, UnitPriceNet = 10, UnitPriceGross = 10, AmountNet = 20, AmountGross = 20 }, 10, null },
        { new() { Quantity = 2, AmountGross = 20 }, null, 10 },
        { new() { Quantity = 0, UnitPriceNet = 7, UnitPriceGross = 8.61m, AmountNet = 14, AmountGross = 17.22m, VatRate = "23" }, 7, 8.61 },
        { new() { Quantity = 3 }, null, null },
    };

    [Theory]
    [MemberData(nameof(Lines))]
    public void UnitPrice_Table(InvoiceLine line, double? net, double? gross)
    {
        Assert.Equal((decimal?)net, StockCountRules.UnitPrice(line, PriceBasis.Net));
        Assert.Equal((decimal?)gross, StockCountRules.UnitPrice(line, PriceBasis.Gross));
    }

    [Fact]
    public void UnitPrice_AbsurdQuantity_DoesNotOverflow_AndIsNotUsable()
    {
        var line = new InvoiceLine { Quantity = 0.000001m, AmountNet = 9_999_999_999_999_999.99m, AmountGross = 9_999_999_999_999_999.99m, VatRate = "zw" };

        var price = StockCountRules.UnitPrice(line, PriceBasis.Net);

        Assert.True(price > 1e21m);
        Assert.Null(StockCountRules.UsablePrice(Purchase("2026-06-01", price), PriceBasis.Net));
    }

    [Theory]
    [InlineData(0.004, false)]
    [InlineData(0.005, true)]
    [InlineData(999_999_999.99, true)]
    [InlineData(1_000_000_000, false)]
    public void UsablePrice_Limits(double price, bool usable) =>
        Assert.Equal(usable, StockCountRules.UsablePrice(Purchase("2026-06-01", (decimal)price), PriceBasis.Net) is not null);

    [Theory]
    [InlineData(2.0, 50.0, 30.0, 60.0)]
    [InlineData(1.0, 80.0, 90.0, 80.0)]
    [InlineData(1.5, 0.01, null, 0.02)]
    [InlineData(0.5, 0.05, null, 0.03)]
    [InlineData(0.0, 5.0, null, 0.0)]
    [InlineData(5.0, null, null, null)]
    [InlineData(null, 5.0, null, null)]
    public void Value_LowerOfBothPrices_HalfUp(double? quantity, double? price, double? market, double? value) =>
        Assert.Equal((decimal?)value, StockCountRules.Value((decimal?)quantity, (decimal?)price, (decimal?)market));
}
