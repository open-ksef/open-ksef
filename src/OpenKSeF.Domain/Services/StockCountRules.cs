using System.Globalization;
using System.Text.RegularExpressions;
using OpenKSeF.Domain.Entities;

namespace OpenKSeF.Domain.Services;

/// <summary>REQ-0059 rules without I/O: product key, unit price, 20% price split and valuation.</summary>
public static partial class StockCountRules
{
    public const decimal MaxPrice = 999_999_999.99m;
    private const char KeySeparator = '\n';

    [GeneratedRegex(@"\s+")]
    private static partial Regex Whitespace();

    public static string NormalizeName(string name) => Whitespace().Replace(name.Trim(), " ").ToUpperInvariant();

    public static string NormalizeUnit(string? unit) => NormalizeName(unit ?? "").TrimEnd('.', ' ');

    public static string GroupKey(string name, string? unit, string currency) =>
        string.Join(KeySeparator, NormalizeName(name), NormalizeUnit(unit), currency);

    public static string KeyName(string groupKey) => groupKey[..groupKey.IndexOf(KeySeparator)];

    public static decimal? UnitPrice(InvoiceLine line, PriceBasis basis)
    {
        var quantity = line.Quantity == 0 ? null : line.Quantity;
        var rate = VatRate(line.VatRate);
        if (basis == PriceBasis.Net)
            return line.AmountNet / quantity
                ?? line.AmountGross / quantity / (1 + rate)
                ?? line.UnitPriceNet
                ?? line.UnitPriceGross / (1 + rate);

        return KnownGross(line.AmountNet, line.AmountGross, rate) / quantity
            ?? KnownGross(line.UnitPriceNet, line.UnitPriceGross, rate);
    }

    // The invoice parser stores gross = net when the line has no VAT rate, so that gross is a guess.
    private static decimal? KnownGross(decimal? net, decimal? gross, decimal? rate) =>
        rate is null && net is not null && net == gross ? null : gross;

    private static decimal? VatRate(string? code)
    {
        if (string.IsNullOrWhiteSpace(code))
            return null;
        return decimal.TryParse(code.Trim(), NumberStyles.AllowDecimalPoint, CultureInfo.InvariantCulture, out var rate) ? rate / 100m : 0m;
    }

    public static decimal Round(decimal price) => Math.Round(price, 2, MidpointRounding.AwayFromZero);

    public static decimal? Price(StockCountPurchase purchase, PriceBasis basis) =>
        basis == PriceBasis.Net ? purchase.PriceNet : purchase.PriceGross;

    public static decimal? UsablePrice(StockCountPurchase purchase, PriceBasis basis) =>
        Price(purchase, basis) is { } price && Round(price) is >= 0.01m and <= MaxPrice ? price : null;

    public static decimal? NewestPrice(IEnumerable<StockCountPurchase> purchases, PriceBasis basis) =>
        purchases.OrderByDescending(Age).Select(p => UsablePrice(p, basis)).FirstOrDefault(p => p is not null);

    /// <summary>Sort key of purchases: a greater value is a newer purchase.</summary>
    public static (DateOnly, DateTime?, int, Guid) Age(StockCountPurchase purchase) =>
        (purchase.IssueDate, purchase.AcquiredAt, purchase.LineNumber, purchase.InvoiceLineId);

    public static bool IsNewer(StockCountPurchase purchase, StockCountPurchase than) => Age(purchase).CompareTo(Age(than)) > 0;

    // Rounding to 12 places only removes the division remainder: 100/3 against 80/3 is exactly 20%.
    public static bool SameRow(decimal lastAdded, decimal price) =>
        Math.Round(Math.Abs(price - lastAdded) - 0.2m * lastAdded, 12) <= 0;

    /// <summary>Splits the purchases of one key into rows where the price jumps against the last price added to the row; rows and the purchases in them are newest first.</summary>
    public static List<List<StockCountPurchase>> Split(IEnumerable<StockCountPurchase> purchases, PriceBasis basis)
    {
        var ordered = purchases.OrderByDescending(Age).ToList();
        var rows = new List<(decimal LastAdded, List<StockCountPurchase> Purchases)>();
        if (ordered.Select(p => UsablePrice(p, basis)).FirstOrDefault(p => p is not null) is not { } firstPrice)
            return [ordered];

        rows.Add((firstPrice, []));
        foreach (var purchase in ordered)
        {
            var price = UsablePrice(purchase, basis);
            var index = price is null ? 0 : rows.FindIndex(r => SameRow(r.LastAdded, price.Value));
            if (index < 0)
            {
                index = rows.Count;
                rows.Add((price!.Value, []));
            }

            rows[index].Purchases.Add(purchase);
            if (price is not null)
                rows[index] = (price.Value, rows[index].Purchases);
        }

        return rows.Select(r => r.Purchases).ToList();
    }

    public static decimal? ValuationPrice(decimal? price, decimal? marketPrice) =>
        price is null ? null : Math.Min(price.Value, marketPrice ?? price.Value);

    public static decimal? Value(decimal? quantity, decimal? price, decimal? marketPrice) =>
        quantity * ValuationPrice(price, marketPrice) is { } value ? Round(value) : null;
}
