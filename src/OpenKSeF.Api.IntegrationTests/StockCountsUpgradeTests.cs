using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using OpenKSeF.Domain.Data;
using OpenKSeF.Domain.Entities;
using OpenKSeF.Domain.Enums;
using Testcontainers.PostgreSql;

namespace OpenKSeF.Api.IntegrationTests;

/// <summary>AddStockCounts adds three empty tables and leaves every existing row byte-equal (ADR-004 M2).</summary>
public sealed class StockCountsUpgradeTests : IAsyncLifetime
{
    private const string PreviousMigration = "20261124132240_AddProformas";
    private static readonly string[] Tables = ["Tenants", "InvoiceHeaders", "InvoiceLines", "AuditEvents"];
    private static readonly DateTime Now = new(2026, 11, 3, 10, 0, 0, DateTimeKind.Utc);

    private readonly PostgreSqlContainer _postgres = new PostgreSqlBuilder("postgres:16-alpine").Build();

    public Task InitializeAsync() => _postgres.StartAsync();

    public Task DisposeAsync() => _postgres.DisposeAsync().AsTask();

    private ApplicationDbContext NewContext() => new(
        new DbContextOptionsBuilder<ApplicationDbContext>().UseNpgsql(_postgres.GetConnectionString()).Options);

    private static async Task<List<string>> HashesAsync(ApplicationDbContext db)
    {
        var hashes = new List<string>();
        foreach (var table in Tables)
            hashes.Add(await db.Database.SqlQueryRaw<string>($"""
                SELECT coalesce(md5(string_agg(to_jsonb(t)::text || ':' || t.xmin::text, ',' ORDER BY to_jsonb(t)::text)), 'empty') AS "Value" FROM "{table}" t
                """).SingleAsync());
        return hashes;
    }

    [Fact]
    public async Task Migration_LeavesPaidInvoiceAndLinesByteEqual()
    {
        List<string> before;
        await using (var db = NewContext())
        {
            await db.GetService<IMigrator>().MigrateAsync(PreviousMigration);
            var tenant = new Tenant { Id = Guid.NewGuid(), UserId = "user-1", Nip = "1111111111", CreatedAt = Now, UpdatedAt = Now };
            db.Tenants.Add(tenant);
            db.InvoiceHeaders.Add(new InvoiceHeader
            {
                Id = Guid.NewGuid(), TenantId = tenant.Id, KSeFInvoiceNumber = "UPGRADE-1", KSeFReferenceNumber = "UPGRADE-1", VendorName = "Dostawca", VendorNip = "1111111111",
                Direction = InvoiceDirection.Received, IssueDate = Now, FirstSeenAt = Now, LastUpdatedAt = Now, IsPaid = true, PaidAt = Now, PaidByUserId = "user-1",
                Lines = [new InvoiceLine { Id = Guid.NewGuid(), LineNumber = 1, Name = "Kawa", Unit = "kg", Quantity = 1.234567m, AmountNet = 10 }],
            });
            db.AuditEvents.Add(new AuditEvent { Id = Guid.NewGuid(), OccurredAt = Now, TenantId = tenant.Id, ActorUserId = "user-1", Action = AuditEvent.InvoicePaid });
            await db.SaveChangesAsync();
            before = await HashesAsync(db);
        }

        await using (var db = NewContext())
        {
            await db.Database.MigrateAsync();

            Assert.DoesNotContain("empty", before);
            Assert.Equal(before, await HashesAsync(db));
            Assert.True((await db.InvoiceHeaders.SingleAsync()).IsPaid);
            Assert.Equal(0, await db.StockCounts.CountAsync() + await db.StockCountRows.CountAsync() + await db.StockCountPurchases.CountAsync());
        }
    }
}
