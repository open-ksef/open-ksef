using Microsoft.EntityFrameworkCore;
using OpenKSeF.Domain.Entities;
using OpenKSeF.Domain.Enums;
using OpenKSeF.Domain.Invoicing;

namespace OpenKSeF.Domain.Data;

public class ApplicationDbContext : DbContext
{
    public ApplicationDbContext(DbContextOptions<ApplicationDbContext> options)
        : base(options)
    {
    }

    public DbSet<Tenant> Tenants => Set<Tenant>();
    public DbSet<KSeFCredential> KSeFCredentials => Set<KSeFCredential>();
    public DbSet<InvoiceHeader> InvoiceHeaders => Set<InvoiceHeader>();
    public DbSet<InvoiceLine> InvoiceLines => Set<InvoiceLine>();
    public DbSet<InvoiceXml> InvoiceXmls => Set<InvoiceXml>();
    public DbSet<SyncState> SyncStates => Set<SyncState>();
    public DbSet<DeviceToken> DeviceTokens => Set<DeviceToken>();
    public DbSet<SystemConfig> SystemConfigs => Set<SystemConfig>();
    public DbSet<IssuedInvoice> IssuedInvoices => Set<IssuedInvoice>();
    public DbSet<IssuedInvoiceLine> IssuedInvoiceLines => Set<IssuedInvoiceLine>();
    public DbSet<SellerProfile> SellerProfiles => Set<SellerProfile>();
    public DbSet<InvoiceNumberCounter> InvoiceNumberCounters => Set<InvoiceNumberCounter>();
    public DbSet<NumberSeriesCounter> NumberSeriesCounters => Set<NumberSeriesCounter>();
    public DbSet<InvoiceTemplate> InvoiceTemplates => Set<InvoiceTemplate>();
    public DbSet<InvoiceTemplateLine> InvoiceTemplateLines => Set<InvoiceTemplateLine>();
    public DbSet<AuditEvent> AuditEvents => Set<AuditEvent>();
    public DbSet<TenantMember> TenantMembers => Set<TenantMember>();
    public DbSet<UserProfile> UserProfiles => Set<UserProfile>();
    public DbSet<TenantInvite> TenantInvites => Set<TenantInvite>();
    public DbSet<StockCount> StockCounts => Set<StockCount>();
    public DbSet<StockCountRow> StockCountRows => Set<StockCountRow>();
    public DbSet<StockCountPurchase> StockCountPurchases => Set<StockCountPurchase>();

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        base.OnModelCreating(modelBuilder);

        // Tenant
        modelBuilder.Entity<Tenant>(entity =>
        {
            entity.HasKey(t => t.Id);
            entity.HasIndex(t => new { t.UserId, t.Nip });
            entity.Property(t => t.UserId).IsRequired().HasMaxLength(256);
            entity.Property(t => t.Nip).IsRequired().HasMaxLength(10);
            entity.Property(t => t.DisplayName).HasMaxLength(200);
        });

        // KSeFCredential
        modelBuilder.Entity<KSeFCredential>(entity =>
        {
            entity.HasKey(k => k.Id);
            entity.HasIndex(k => k.TenantId).IsUnique();
            entity.Property(k => k.Type)
                .HasDefaultValue(CredentialType.Token)
                .HasConversion<int>();
            entity.Property(k => k.CertificateFingerprint).HasMaxLength(128);
            entity.HasOne(k => k.Tenant)
                .WithMany(t => t.KSeFCredentials)
                .HasForeignKey(k => k.TenantId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        // InvoiceHeader
        modelBuilder.Entity<InvoiceHeader>(entity =>
        {
            entity.HasKey(i => i.Id);
            entity.HasIndex(i => new { i.TenantId, i.KSeFInvoiceNumber }).IsUnique();
            entity.HasIndex(i => i.IssueDate);
            entity.Property(i => i.KSeFInvoiceNumber).IsRequired().HasMaxLength(100);
            entity.Property(i => i.KSeFReferenceNumber).IsRequired().HasMaxLength(100);
            entity.Property(i => i.InvoiceNumber).HasMaxLength(256);
            entity.Property(i => i.VendorName).IsRequired().HasMaxLength(512);
            entity.Property(i => i.VendorNip).IsRequired().HasMaxLength(10);
            entity.Property(i => i.BuyerName).HasMaxLength(512);
            entity.Property(i => i.BuyerNip).HasMaxLength(10);
            entity.Property(i => i.BuyerIdType).HasMaxLength(8);
            entity.Property(i => i.BuyerForeignId).HasMaxLength(50);
            entity.Property(i => i.Direction)
                .HasDefaultValue(InvoiceDirection.Received)
                .HasConversion<string>()
                .HasMaxLength(16);
            entity.Property(i => i.AmountNet).HasPrecision(18, 2);
            entity.Property(i => i.AmountVat).HasPrecision(18, 2);
            entity.Property(i => i.AmountGross).HasPrecision(18, 2);
            entity.Property(i => i.Currency).IsRequired().HasMaxLength(3).HasDefaultValue("PLN");
            entity.Property(i => i.InvoiceType).HasMaxLength(50);
            entity.Property(i => i.VendorBankAccount).HasMaxLength(34);
            entity.Property(i => i.SettlementAmount).HasPrecision(18, 2);
            entity.Property(i => i.FactorBankAccount).HasMaxLength(34);
            entity.Property(i => i.FactorNip).HasMaxLength(10);
            entity.Property(i => i.FactorName).HasMaxLength(512);
            entity.Property(i => i.PaidByUserId).HasMaxLength(256);
            entity.HasOne(i => i.Tenant)
                .WithMany(t => t.Invoices)
                .HasForeignKey(i => i.TenantId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        // InvoiceLine
        modelBuilder.Entity<InvoiceLine>(entity =>
        {
            entity.HasKey(l => l.Id);
            entity.HasIndex(l => l.InvoiceHeaderId);
            entity.Property(l => l.Name).HasMaxLength(512);
            entity.Property(l => l.Unit).HasMaxLength(256);
            entity.Property(l => l.VatRate).HasMaxLength(50);
            entity.Property(l => l.Quantity).HasPrecision(22, 6);
            entity.Property(l => l.UnitPriceNet).HasPrecision(22, 6);
            entity.Property(l => l.UnitPriceGross).HasPrecision(22, 6);
            entity.Property(l => l.AmountNet).HasPrecision(18, 2);
            entity.Property(l => l.AmountGross).HasPrecision(18, 2);
            entity.Property(l => l.AmountVat).HasPrecision(18, 2);
            entity.HasOne(l => l.InvoiceHeader)
                .WithMany(i => i.Lines)
                .HasForeignKey(l => l.InvoiceHeaderId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        modelBuilder.Entity<InvoiceXml>(entity =>
        {
            entity.HasKey(x => x.InvoiceHeaderId);
            entity.Property(x => x.Sha256).IsRequired().HasMaxLength(44);
            entity.HasOne(x => x.InvoiceHeader)
                .WithOne(i => i.Xml)
                .HasForeignKey<InvoiceXml>(x => x.InvoiceHeaderId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        // SyncState (one-to-one with Tenant)
        modelBuilder.Entity<SyncState>(entity =>
        {
            entity.HasKey(s => s.Id);
            entity.HasIndex(s => s.TenantId).IsUnique();
            entity.Property(s => s.LastErrorCategory).HasMaxLength(32);
            entity.HasOne(s => s.Tenant)
                .WithOne(t => t.SyncState)
                .HasForeignKey<SyncState>(s => s.TenantId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        // DeviceToken
        modelBuilder.Entity<DeviceToken>(entity =>
        {
            entity.HasKey(d => d.Id);
            entity.HasIndex(d => d.UserId);
            entity.HasIndex(d => d.Token).IsUnique();
            entity.Property(d => d.UserId).IsRequired().HasMaxLength(256);
            entity.Property(d => d.Token).IsRequired().HasMaxLength(512);
            entity.HasOne(d => d.Tenant)
                .WithMany(t => t.DeviceTokens)
                .HasForeignKey(d => d.TenantId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        // SystemConfig (key-value store for runtime config)
        modelBuilder.Entity<SystemConfig>(entity =>
        {
            entity.HasKey(s => s.Key);
            entity.Property(s => s.Key).HasMaxLength(128);
            entity.Property(s => s.Value).IsRequired();
        });

        modelBuilder.Entity<IssuedInvoice>(entity =>
        {
            entity.HasKey(i => i.Id);
            entity.Property<uint>("Version").IsRowVersion();
            entity.HasIndex(i => new { i.TenantId, i.Number }).IsUnique().HasFilter("\"Number\" IS NOT NULL");
            entity.HasIndex(i => new { i.Status, i.NextAttemptAt });
            entity.HasIndex(i => new { i.TenantId, i.CreatedAt });
            entity.HasIndex(i => new { i.TenantId, i.KsefNumber });
            entity.HasIndex(i => new { i.TenantId, i.CorrectedInvoiceId });
            entity.HasIndex(i => new { i.TenantId, i.OrderChainId });
            entity.HasIndex(i => new { i.TenantId, i.ProformaId });
            entity.Property(i => i.AdvanceAmount).HasPrecision(18, 2);
            entity.Property(i => i.InvoiceType)
                .HasConversion(t => t.Code(), code => IssuedInvoiceTypes.Parse(code))
                .HasMaxLength(8)
                .HasDefaultValue(IssuedInvoiceType.Vat);
            entity.Property(i => i.CorrectionReason).HasMaxLength(256);
            entity.Property(i => i.CorrectionMode).HasConversion<string>().HasMaxLength(16);
            entity.Property(i => i.Status).HasConversion<string>().HasMaxLength(16);
            entity.Property(i => i.Number).HasMaxLength(256);
            entity.Property(i => i.NumberPeriod).HasMaxLength(7);
            entity.Property(i => i.SellerNip).HasMaxLength(10);
            entity.Property(i => i.SellerName).HasMaxLength(512);
            entity.Property(i => i.SellerAddressLine1).HasMaxLength(512);
            entity.Property(i => i.SellerAddressLine2).HasMaxLength(512);
            entity.Property(i => i.SellerBankAccount).HasMaxLength(26);
            entity.Property(i => i.SellerIban).HasMaxLength(34);
            entity.Property(i => i.SellerBankSwift).HasMaxLength(11);
            entity.Property(i => i.SellerBankName).HasMaxLength(256);
            entity.Property(i => i.BuyerKind).HasConversion<string>().HasMaxLength(16);
            entity.Property(i => i.BuyerNip).HasMaxLength(10);
            entity.Property(i => i.BuyerName).HasMaxLength(512);
            entity.Property(i => i.BuyerAddressLine1).HasMaxLength(512);
            entity.Property(i => i.BuyerAddressLine2).HasMaxLength(512);
            entity.Property(i => i.BuyerCountryCode).HasMaxLength(2);
            entity.Property(i => i.BuyerIdType).HasMaxLength(8);
            entity.Property(i => i.BuyerForeignId).HasMaxLength(50);
            entity.Property(i => i.Currency).IsRequired().HasMaxLength(3).HasDefaultValue(IssuedInvoice.DefaultCurrency);
            entity.Property(i => i.ExchangeRate).HasPrecision(18, 6);
            entity.Property(i => i.PaymentMethod).HasConversion<string>().HasMaxLength(16);
            entity.Property(i => i.ExemptionBasisKind).HasConversion<string>().HasMaxLength(16);
            entity.Property(i => i.ExemptionBasisText).HasMaxLength(256);
            entity.Property(i => i.TotalNet).HasPrecision(18, 2);
            entity.Property(i => i.TotalVat).HasPrecision(18, 2);
            entity.Property(i => i.TotalGross).HasPrecision(18, 2);
            entity.Property(i => i.KsefEnvironment).HasMaxLength(16);
            entity.Property(i => i.VerificationUrl).HasMaxLength(512);
            entity.Property(i => i.KsefSessionRef).HasMaxLength(100);
            entity.Property(i => i.KsefElementRef).HasMaxLength(100);
            entity.Property(i => i.KsefNumber).HasMaxLength(64);
            entity.Property(i => i.KsefStatusDescription).HasMaxLength(1000);
            entity.Property(i => i.LastError).HasMaxLength(1000);
            entity.HasMany(i => i.Lines)
                .WithOne()
                .HasForeignKey(l => l.IssuedInvoiceId)
                .OnDelete(DeleteBehavior.Cascade);
            entity.Navigation(i => i.Lines).UsePropertyAccessMode(PropertyAccessMode.Field);
            entity.HasOne<Tenant>()
                .WithMany()
                .HasForeignKey(i => i.TenantId)
                .OnDelete(DeleteBehavior.Restrict);
        });

        modelBuilder.Entity<IssuedInvoiceLine>(entity =>
        {
            entity.HasKey(l => l.Id);
            entity.Property(l => l.Id).ValueGeneratedNever();
            entity.HasIndex(l => new { l.IssuedInvoiceId, l.LineNo });
            entity.Property(l => l.Name).IsRequired().HasMaxLength(512);
            entity.Property(l => l.Unit).IsRequired().HasMaxLength(256);
            entity.Property(l => l.Quantity).HasPrecision(18, 6);
            entity.Property(l => l.UnitNetPrice).HasPrecision(18, 2);
            entity.Property(l => l.VatRate)
                .HasConversion(r => r.Code(), code => VatRates.Parse(code))
                .HasMaxLength(8);
            entity.Property(l => l.NetAmount).HasPrecision(18, 2);
            entity.Property(l => l.VatAmount).HasPrecision(18, 2);
        });

        modelBuilder.Entity<SellerProfile>(entity =>
        {
            entity.HasKey(p => p.TenantId);
            entity.Property<uint>("Version").IsRowVersion();
            entity.Property(p => p.LegalName).HasMaxLength(512);
            entity.Property(p => p.AddressLine1).HasMaxLength(512);
            entity.Property(p => p.AddressLine2).HasMaxLength(512);
            entity.Property(p => p.BankAccount).HasMaxLength(26);
            entity.Property(p => p.BankSwift).HasMaxLength(11);
            entity.Property(p => p.BankName).HasMaxLength(256);
            entity.Property(p => p.ForeignBankAccount).HasMaxLength(34);
            entity.Property(p => p.ForeignBankSwift).HasMaxLength(11);
            entity.Property(p => p.ForeignBankName).HasMaxLength(256);
            entity.Property(p => p.NumberingPattern).IsRequired().HasMaxLength(100);
            entity.Property(p => p.CorrectionNumberingPattern).IsRequired().HasMaxLength(100).HasDefaultValue(InvoiceNumbering.DefaultCorrectionPattern);
            entity.Property(p => p.AdvanceNumberingPattern).IsRequired().HasMaxLength(100).HasDefaultValue(InvoiceNumbering.DefaultAdvancePattern);
            entity.Property(p => p.ProformaNumberingPattern).IsRequired().HasMaxLength(100).HasDefaultValue(InvoiceNumbering.DefaultProformaPattern);
            entity.HasOne<Tenant>()
                .WithOne()
                .HasForeignKey<SellerProfile>(p => p.TenantId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        modelBuilder.Entity<InvoiceNumberCounter>(entity =>
        {
            entity.HasKey(c => new { c.TenantId, c.Period });
            entity.Property(c => c.Period).HasMaxLength(7);
            entity.HasOne<Tenant>()
                .WithMany()
                .HasForeignKey(c => c.TenantId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        modelBuilder.Entity<NumberSeriesCounter>(entity =>
        {
            entity.HasKey(c => new { c.TenantId, c.Series, c.Period });
            entity.Property(c => c.Series).HasMaxLength(8);
            entity.Property(c => c.Period).HasMaxLength(7);
            entity.HasOne<Tenant>()
                .WithMany()
                .HasForeignKey(c => c.TenantId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        modelBuilder.Entity<InvoiceTemplate>(entity =>
        {
            entity.HasKey(t => t.Id);
            entity.Property(t => t.Id).ValueGeneratedNever();
            entity.HasIndex(t => t.TenantId);
            entity.Property(t => t.Name).IsRequired().HasMaxLength(InvoiceTemplate.MaxNameLength);
            entity.Property(t => t.BuyerKind).HasConversion<string>().HasMaxLength(16);
            entity.Property(t => t.BuyerNip).HasMaxLength(10);
            entity.Property(t => t.BuyerName).HasMaxLength(512);
            entity.Property(t => t.BuyerAddressLine1).HasMaxLength(512);
            entity.Property(t => t.BuyerAddressLine2).HasMaxLength(512);
            entity.Property(t => t.BuyerCountryCode).HasMaxLength(2);
            entity.Property(t => t.BuyerIdType).HasMaxLength(8);
            entity.Property(t => t.BuyerForeignId).HasMaxLength(50);
            entity.Property(t => t.Currency).IsRequired().HasMaxLength(3);
            entity.Property(t => t.PaymentMethod).HasConversion<string>().HasMaxLength(16);
            entity.Property(t => t.ExemptionBasisKind).HasConversion<string>().HasMaxLength(16);
            entity.Property(t => t.ExemptionBasisText).HasMaxLength(256);
            entity.HasMany(t => t.Lines)
                .WithOne()
                .HasForeignKey(l => l.InvoiceTemplateId)
                .OnDelete(DeleteBehavior.Cascade);
            entity.Navigation(t => t.Lines).UsePropertyAccessMode(PropertyAccessMode.Field);
            entity.HasOne<Tenant>()
                .WithMany()
                .HasForeignKey(t => t.TenantId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        modelBuilder.Entity<InvoiceTemplateLine>(entity =>
        {
            entity.HasKey(l => l.Id);
            entity.Property(l => l.Id).ValueGeneratedNever();
            entity.HasIndex(l => new { l.InvoiceTemplateId, l.LineNo });
            entity.Property(l => l.Name).IsRequired().HasMaxLength(512);
            entity.Property(l => l.Unit).IsRequired().HasMaxLength(256);
            entity.Property(l => l.Quantity).HasPrecision(18, 6);
            entity.Property(l => l.UnitNetPrice).HasPrecision(18, 2);
            entity.Property(l => l.VatRate)
                .HasConversion(r => r.Code(), code => VatRates.Parse(code))
                .HasMaxLength(8);
        });

        modelBuilder.Entity<AuditEvent>(entity =>
        {
            entity.HasKey(a => a.Id);
            entity.Property(a => a.ActorUserId).HasMaxLength(256);
            entity.Property(a => a.ActorEmail).HasMaxLength(320);
            entity.Property(a => a.Action).HasMaxLength(64);
            entity.Property(a => a.TargetUserId).HasMaxLength(256);
            entity.Property(a => a.TargetEmail).HasMaxLength(320);
            entity.Property(a => a.ActorName).HasMaxLength(320);
            entity.Property(a => a.Target).HasMaxLength(320);
            entity.HasIndex(a => new { a.TenantId, a.OccurredAt });
            entity.HasIndex(a => new { a.ActorUserId, a.OccurredAt });
            entity.HasOne<Tenant>()
                .WithMany()
                .HasForeignKey(a => a.TenantId)
                .OnDelete(DeleteBehavior.SetNull);
        });

        modelBuilder.Entity<UserProfile>(entity =>
        {
            entity.HasKey(p => p.UserId);
            entity.Property(p => p.UserId).HasMaxLength(256);
            entity.Property(p => p.Email).HasMaxLength(320);
            entity.Property(p => p.DisplayName).HasMaxLength(200);
            entity.HasIndex(p => p.Email);
        });

        modelBuilder.Entity<TenantMember>(entity =>
        {
            entity.HasKey(m => new { m.TenantId, m.UserId });
            entity.HasIndex(m => m.UserId);
            entity.Property(m => m.UserId).HasMaxLength(256);
            entity.Property(m => m.Role).HasConversion<string>().HasMaxLength(32);
            entity.HasOne<Tenant>()
                .WithMany()
                .HasForeignKey(m => m.TenantId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        modelBuilder.Entity<TenantInvite>(entity =>
        {
            entity.HasKey(i => i.Id);
            entity.Property(i => i.Email).HasMaxLength(320);
            entity.Property(i => i.Role).HasConversion<string>().HasMaxLength(32);
            entity.Property(i => i.Status).HasConversion<string>().HasMaxLength(16);
            entity.Property(i => i.TokenHash).HasMaxLength(64).IsFixedLength();
            entity.Property(i => i.InvitedByUserId).HasMaxLength(256);
            entity.Property(i => i.AcceptedByUserId).HasMaxLength(256);
            entity.HasIndex(i => i.TokenHash).IsUnique();
            entity.HasIndex(i => new { i.TenantId, i.Email }).IsUnique().HasFilter("\"Status\" = 'Pending'");
            entity.HasIndex(i => i.Email);
            entity.HasOne<Tenant>()
                .WithMany()
                .HasForeignKey(i => i.TenantId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        modelBuilder.Entity<StockCount>(entity =>
        {
            entity.HasKey(c => c.Id);
            entity.Property(c => c.Id).ValueGeneratedNever();
            entity.HasIndex(c => new { c.TenantId, c.CountDate });
            entity.Property(c => c.PriceBasis).HasConversion<string>().HasMaxLength(8);
            entity.Property(c => c.CompanyName).HasMaxLength(512);
            entity.HasOne<Tenant>()
                .WithMany()
                .HasForeignKey(c => c.TenantId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        modelBuilder.Entity<StockCountRow>(entity =>
        {
            entity.HasKey(r => r.Id);
            entity.Property(r => r.Id).ValueGeneratedNever();
            entity.Property(r => r.GroupKey).HasMaxLength(800);
            entity.Property(r => r.Name).HasMaxLength(512);
            entity.Property(r => r.Unit).HasMaxLength(256);
            entity.Property(r => r.Quantity).HasPrecision(18, 3);
            entity.Property(r => r.Price).HasPrecision(18, 2);
            entity.Property(r => r.MarketPrice).HasPrecision(18, 2);
            entity.Property(r => r.ThirdPartyOwner).HasMaxLength(512);
            entity.Property(r => r.SupplierName).HasMaxLength(512);
            entity.Property(r => r.Currency).HasMaxLength(3);
            entity.HasOne<StockCount>()
                .WithMany()
                .HasForeignKey(r => r.StockCountId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        modelBuilder.Entity<StockCountPurchase>(entity =>
        {
            entity.HasKey(p => new { p.StockCountId, p.InvoiceLineId });
            entity.Property(p => p.InvoiceNumber).HasMaxLength(256);
            entity.Property(p => p.SupplierName).HasMaxLength(512);
            entity.Property(p => p.SupplierNip).HasMaxLength(10);
            entity.HasOne<StockCountRow>()
                .WithMany()
                .HasForeignKey(p => p.RowId)
                .OnDelete(DeleteBehavior.Cascade);
        });
    }
}
