namespace OpenKSeF.Domain.Entities;

public enum PriceBasis
{
    Net,
    Gross,
}

/// <summary>A stocktake (remanent, REQ-0059) of one company at one date. <c>ClosedAt</c> null = draft.</summary>
public class StockCount
{
    public Guid Id { get; set; }
    public Guid TenantId { get; set; }
    public DateOnly CountDate { get; set; }
    public int Days { get; set; }
    public PriceBasis PriceBasis { get; set; }
    public required string CompanyName { get; set; }
    public DateTime CreatedAt { get; set; }
    public DateTime? ClosedAt { get; set; }
}

/// <summary>One counted item. <c>Quantity</c> null = unmarked, 0 = gone, above 0 = in stock; <c>GroupKey</c> null = typed by the user.</summary>
public class StockCountRow
{
    public Guid Id { get; set; }
    public Guid StockCountId { get; set; }
    public string? GroupKey { get; set; }
    public required string Name { get; set; }
    public string? Unit { get; set; }
    public decimal? Quantity { get; set; }
    public decimal? Price { get; set; }
    public bool PriceTyped { get; set; }
    public bool Edited { get; set; }
    public decimal? MarketPrice { get; set; }
    public string? ThirdPartyOwner { get; set; }
    public decimal? BoughtQuantity { get; set; }
    public DateOnly? LastPurchaseOn { get; set; }
    public string? SupplierName { get; set; }
    public required string Currency { get; set; }
    public decimal? SourcePrice { get; set; }
    public decimal? NewerPrice { get; set; }
    public bool PriceJump { get; set; }
    public bool CorrectionHint { get; set; }
    public DateTime CreatedAt { get; set; }
}

/// <summary>Copy of one purchase invoice line, so a closed count never depends on the invoice.</summary>
public class StockCountPurchase
{
    public Guid StockCountId { get; set; }
    public Guid InvoiceLineId { get; set; }
    public Guid RowId { get; set; }
    public DateOnly IssueDate { get; set; }
    public DateTime? AcquiredAt { get; set; }
    public int LineNumber { get; set; }
    public required string InvoiceNumber { get; set; }
    public required string SupplierName { get; set; }
    public required string SupplierNip { get; set; }
    public decimal? Quantity { get; set; }
    public decimal? PriceNet { get; set; }
    public decimal? PriceGross { get; set; }
}
