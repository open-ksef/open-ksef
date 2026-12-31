using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using OpenKSeF.Api.Authorization;
using OpenKSeF.Api.Models;
using OpenKSeF.Api.Services;
using OpenKSeF.Domain.Data;
using OpenKSeF.Domain.Entities;
using OpenKSeF.Domain.Invoicing;
using OpenKSeF.Domain.Services;

namespace OpenKSeF.Api.Controllers;

[ApiController]
[Route("api/tenants/{tenantId:guid}/stock-counts")]
[Authorize]
[ProducesResponseType(StatusCodes.Status403Forbidden)]
[ProducesResponseType(StatusCodes.Status404NotFound)]
public class StockCountsController(ApplicationDbContext db, StockCountService stockCounts, ICurrentUserService currentUser) : ControllerBase
{
    public const string RowSaveRateLimitPolicy = "stock-count-row-save";

    [HttpGet]
    [TenantAccess(TenantPermissions.InvoicesRead)]
    [ProducesResponseType(typeof(List<StockCountListItemResponse>), StatusCodes.Status200OK)]
    public async Task<IActionResult> List(Guid tenantId, CancellationToken ct) =>
        Ok((await stockCounts.ListAsync(tenantId, ct)).Select(StockCountListItemResponse.From).ToList());

    [HttpPost]
    [TenantAccess(TenantPermissions.StockCountsEdit)]
    [ProducesResponseType(typeof(StockCountResponse), StatusCodes.Status201Created)]
    [ProducesResponseType(typeof(ValidationEnvelope), StatusCodes.Status400BadRequest)]
    public Task<IActionResult> Create(Guid tenantId, [FromBody] CreateStockCountRequest request, CancellationToken ct) =>
        GuardedAsync(async () =>
        {
            var id = await stockCounts.CreateAsync(tenantId, request.CountDate, request.Days, request.PriceBasis, ct);
            return CreatedAtAction(nameof(Get), new { tenantId, id }, StockCountResponse.From((await stockCounts.GetAsync(tenantId, id, ct))!));
        });

    [HttpGet("{id:guid}")]
    [TenantAccess(TenantPermissions.InvoicesRead)]
    [ProducesResponseType(typeof(StockCountResponse), StatusCodes.Status200OK)]
    public async Task<IActionResult> Get(Guid tenantId, Guid id, CancellationToken ct) =>
        await stockCounts.GetAsync(tenantId, id, ct) is { } view ? Ok(StockCountResponse.From(view)) : NotFound();

    [HttpPatch("{id:guid}")]
    [TenantAccess(TenantPermissions.StockCountsEdit)]
    [ProducesResponseType(typeof(StockCountResponse), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(ValidationEnvelope), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status409Conflict)]
    public Task<IActionResult> Update(Guid tenantId, Guid id, [FromBody] UpdateStockCountRequest request, CancellationToken ct) =>
        GuardedAsync(async () =>
            await stockCounts.UpdateAsync(tenantId, id, request.PriceBasis, request.CompanyName, ct) ? await Get(tenantId, id, ct) : NotFound());

    [HttpDelete("{id:guid}")]
    [TenantAccess(TenantPermissions.StockCountsClose)]
    [ProducesResponseType(StatusCodes.Status204NoContent)]
    [ProducesResponseType(StatusCodes.Status409Conflict)]
    public Task<IActionResult> Delete(Guid tenantId, Guid id, CancellationToken ct) =>
        GuardedAsync(async () =>
            await AuditAsync(tenantId, id, AuditEvent.StockCountDeleted, ct) && await stockCounts.DeleteAsync(tenantId, id, ct) ? NoContent() : NotFound());

    [HttpPost("{id:guid}/load")]
    [TenantAccess(TenantPermissions.StockCountsEdit)]
    [ProducesResponseType(typeof(StockCountResponse), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(ValidationEnvelope), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status409Conflict)]
    public Task<IActionResult> Load(Guid tenantId, Guid id, [FromBody] LoadStockCountRequest request, CancellationToken ct) =>
        GuardedAsync(async () => await stockCounts.LoadAsync(tenantId, id, request.Days, ct) ? await Get(tenantId, id, ct) : NotFound());

    [HttpGet("{id:guid}/notices")]
    [TenantAccess(TenantPermissions.InvoicesRead)]
    [ProducesResponseType(typeof(StockCountNoticesResponse), StatusCodes.Status200OK)]
    public async Task<IActionResult> Notices(Guid tenantId, Guid id, CancellationToken ct) =>
        await stockCounts.NoticesAsync(tenantId, id, ct) is { } notices
            ? Ok(new StockCountNoticesResponse(
                notices.OldestInvoiceDate,
                StockCountNoticeInvoiceResponse.From(notices.Corrections),
                StockCountNoticeInvoiceResponse.From(notices.NotLoaded),
                new(notices.NegativeLineCount, StockCountNoticeInvoiceResponse.From(notices.NegativeLineInvoices))))
            : NotFound();

    [HttpPost("{id:guid}/close")]
    [TenantAccess(TenantPermissions.StockCountsClose)]
    [ProducesResponseType(typeof(StockCountResponse), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status409Conflict)]
    public Task<IActionResult> Close(Guid tenantId, Guid id, CancellationToken ct) =>
        GuardedAsync(async () =>
            await AuditAsync(tenantId, id, AuditEvent.StockCountClosed, ct) && await stockCounts.CloseAsync(tenantId, id, ct) ? await Get(tenantId, id, ct) : NotFound());

    [HttpPost("{id:guid}/reopen")]
    [TenantAccess(TenantPermissions.StockCountsClose)]
    [ProducesResponseType(typeof(StockCountResponse), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status409Conflict)]
    public Task<IActionResult> Reopen(Guid tenantId, Guid id, CancellationToken ct) =>
        GuardedAsync(async () =>
            await AuditAsync(tenantId, id, AuditEvent.StockCountReopened, ct) && await stockCounts.ReopenAsync(tenantId, id, ct) ? await Get(tenantId, id, ct) : NotFound());

    [HttpPost("{id:guid}/rows")]
    [TenantAccess(TenantPermissions.StockCountsEdit)]
    [ProducesResponseType(typeof(StockCountRowResponse), StatusCodes.Status201Created)]
    [ProducesResponseType(typeof(ValidationEnvelope), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status409Conflict)]
    public Task<IActionResult> AddRow(Guid tenantId, Guid id, [FromBody] CreateStockCountRowRequest request, CancellationToken ct) =>
        GuardedAsync(async () =>
            await stockCounts.AddRowAsync(tenantId, id, new(request.Id, request.Name, request.Unit, request.Quantity, request.Price, request.ThirdPartyOwner), ct) is { } row
                ? CreatedAtAction(nameof(Get), new { tenantId, id }, StockCountRowResponse.From(row))
                : NotFound());

    [HttpPost("{id:guid}/rows/mark-gone")]
    [TenantAccess(TenantPermissions.StockCountsEdit)]
    [ProducesResponseType(StatusCodes.Status204NoContent)]
    [ProducesResponseType(typeof(ValidationEnvelope), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status409Conflict)]
    public Task<IActionResult> MarkGone(Guid tenantId, Guid id, [FromBody] MarkStockCountRowsGoneRequest request, CancellationToken ct) =>
        GuardedAsync(async () => await stockCounts.MarkGoneAsync(tenantId, id, request.RowIds, ct) ? NoContent() : NotFound());

    [HttpPatch("{id:guid}/rows/{rowId:guid}")]
    [EnableRateLimiting(RowSaveRateLimitPolicy)]
    [TenantAccess(TenantPermissions.StockCountsEdit)]
    [ProducesResponseType(typeof(StockCountRowResponse), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(ValidationEnvelope), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status409Conflict)]
    public Task<IActionResult> UpdateRow(Guid tenantId, Guid id, Guid rowId, [FromBody] UpdateStockCountRowRequest request, CancellationToken ct) =>
        GuardedAsync(async () =>
            await stockCounts.UpdateRowAsync(tenantId, id, rowId, request.Patch, ct) is { } row ? Ok(StockCountRowResponse.From(row)) : NotFound());

    [HttpGet("{id:guid}/rows/{rowId:guid}/purchases")]
    [TenantAccess(TenantPermissions.InvoicesRead)]
    [ProducesResponseType(typeof(List<StockCountPurchaseResponse>), StatusCodes.Status200OK)]
    public async Task<IActionResult> Purchases(Guid tenantId, Guid id, Guid rowId, CancellationToken ct) =>
        await stockCounts.PurchasesAsync(tenantId, id, rowId, ct) is { } found
            ? Ok(found.Purchases.Select(p => new StockCountPurchaseResponse(
                p.IssueDate, p.InvoiceNumber, p.SupplierName, p.Quantity,
                StockCountRowResponse.Rounded(StockCountRules.Price(p, found.Basis)), found.Row.Currency)).ToList())
            : NotFound();

    // Added before the service saves on the same DbContext, so the event and the change commit together.
    private async Task<bool> AuditAsync(Guid tenantId, Guid id, string action, CancellationToken ct)
    {
        if (await stockCounts.CountDateAsync(tenantId, id, ct) is not { } countDate)
            return false;
        await TenantAudit.AddAsync(db, tenantId, currentUser.UserId, action, countDate.ToString("yyyy-MM-dd"));
        return true;
    }

    private async Task<IActionResult> GuardedAsync(Func<Task<IActionResult>> action)
    {
        try
        {
            return await action();
        }
        catch (InvoiceValidationException e)
        {
            return BadRequest(new ValidationEnvelope(e.Errors.Select(c => new ValidationIssue(c.Code, c.Field, c.Message)).ToList(), []));
        }
        catch (InvoiceStateException e)
        {
            return Conflict(new { message = e.Message, code = e.Code });
        }
    }
}
