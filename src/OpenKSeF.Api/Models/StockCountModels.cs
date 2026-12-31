using OpenKSeF.Domain.Entities;
using OpenKSeF.Domain.Services;

namespace OpenKSeF.Api.Models;

public record CreateStockCountRequest(DateOnly? CountDate, int? Days, string? PriceBasis);

public record UpdateStockCountRequest(string? PriceBasis = null, string? CompanyName = null);

public record LoadStockCountRequest(int? Days);

public record MarkStockCountRowsGoneRequest(IReadOnlyList<Guid>? RowIds);

public record CreateStockCountRowRequest(string? Name, string? Unit, decimal? Quantity, decimal? Price = null, string? ThirdPartyOwner = null, Guid? Id = null);

/// <summary>Absent = unchanged; null clears quantity, price and marketPrice.</summary>
public record UpdateStockCountRowRequest
{
    internal StockCountRowPatch Patch { get; } = new();

    public decimal? Quantity { get => Patch.Quantity?.Value; init => Patch.Quantity = new(value); }
    public string? Name { get => Patch.Name?.Value; init => Patch.Name = new(value); }
    public string? Unit { get => Patch.Unit?.Value; init => Patch.Unit = new(value); }
    public decimal? Price { get => Patch.Price?.Value; init => Patch.Price = new(value); }
    public decimal? MarketPrice { get => Patch.MarketPrice?.Value; init => Patch.MarketPrice = new(value); }
    public string? ThirdPartyOwner { get => Patch.ThirdPartyOwner?.Value; init => Patch.ThirdPartyOwner = new(value); }
}

public record StockCountListItemResponse(Guid Id, DateOnly CountDate, string Status, DateTime CreatedAt, int ItemCount, int UnmarkedCount, decimal Total)
{
    public static StockCountListItemResponse From(StockCountSummary summary) => new(
        summary.Count.Id, summary.Count.CountDate, StatusOf(summary.Count), summary.Count.CreatedAt, summary.ItemCount, summary.UnmarkedCount, summary.Total);

    public static string StatusOf(StockCount count) => count.ClosedAt is null ? "Draft" : "Closed";
}

public record StockCountResponse(
    Guid Id,
    DateOnly CountDate,
    string Status,
    DateTime CreatedAt,
    int ItemCount,
    int UnmarkedCount,
    decimal Total,
    int Days,
    string PriceBasis,
    string CompanyName,
    string Nip,
    DateTime? ClosedAt,
    IReadOnlyList<StockCountRowResponse> Rows)
{
    public static StockCountResponse From(StockCountView view)
    {
        var rows = view.Rows.Select(StockCountRowResponse.From).ToList();
        var count = view.Count;
        return new(
            count.Id, count.CountDate, StockCountListItemResponse.StatusOf(count), count.CreatedAt,
            rows.Count(r => r.Quantity > 0), rows.Count(r => r.Quantity is null), rows.Sum(r => r.Value) ?? 0,
            count.Days, count.PriceBasis.ToString(), count.CompanyName, view.Nip, count.ClosedAt, rows);
    }
}

public record StockCountRowResponse(
    Guid Id,
    string? GroupKey,
    bool IsManual,
    string Name,
    string? Unit,
    decimal? Quantity,
    decimal? BoughtQuantity,
    decimal? Price,
    bool PriceTyped,
    decimal? MarketPrice,
    decimal? ValuationPrice,
    decimal? Value,
    string Currency,
    decimal? OriginalPrice,
    DateOnly? LastPurchaseOn,
    string? SupplierName,
    string? ThirdPartyOwner,
    bool PriceJump,
    bool CorrectionHint,
    decimal? NewerPrice,
    DateTime CreatedAt)
{
    public static StockCountRowResponse From(StockCountRow row) => new(
        row.Id, row.GroupKey, row.GroupKey is null, row.Name, row.Unit, row.Quantity, row.BoughtQuantity,
        row.Price, row.PriceTyped, row.MarketPrice,
        StockCountRules.ValuationPrice(row.Price, row.MarketPrice), StockCountRules.Value(row.Quantity, row.Price, row.MarketPrice),
        row.Currency, row.Currency == "PLN" ? null : Rounded(row.SourcePrice), row.LastPurchaseOn, row.SupplierName, row.ThirdPartyOwner,
        row.PriceJump, row.CorrectionHint, Rounded(row.NewerPrice), row.CreatedAt);

    public static decimal? Rounded(decimal? price) => price is { } value ? StockCountRules.Round(value) : null;
}

public record StockCountPurchaseResponse(DateOnly IssueDate, string InvoiceNumber, string SupplierName, decimal? Quantity, decimal? UnitPrice, string Currency);

public record StockCountNoticesResponse(
    DateOnly? OldestInvoiceDate,
    IReadOnlyList<StockCountNoticeInvoiceResponse> Corrections,
    IReadOnlyList<StockCountNoticeInvoiceResponse> NotLoaded,
    StockCountNegativeLinesResponse NegativeLines);

public record StockCountNegativeLinesResponse(int LineCount, IReadOnlyList<StockCountNoticeInvoiceResponse> Invoices);

public record StockCountNoticeInvoiceResponse(string KsefInvoiceNumber, string? InvoiceNumber, string SupplierName, DateOnly IssueDate)
{
    public static List<StockCountNoticeInvoiceResponse> From(IReadOnlyList<StockCountNoticeInvoice> invoices) =>
        invoices.Select(i => new StockCountNoticeInvoiceResponse(i.KsefInvoiceNumber, i.InvoiceNumber, i.SupplierName, DateOnly.FromDateTime(i.IssueDate))).ToList();
}
