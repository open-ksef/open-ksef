using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace OpenKSeF.Domain.Data.Migrations
{
    /// <inheritdoc />
    public partial class AddStockCounts : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "StockCounts",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uuid", nullable: false),
                    TenantId = table.Column<Guid>(type: "uuid", nullable: false),
                    CountDate = table.Column<DateOnly>(type: "date", nullable: false),
                    Days = table.Column<int>(type: "integer", nullable: false),
                    PriceBasis = table.Column<string>(type: "character varying(8)", maxLength: 8, nullable: false),
                    CompanyName = table.Column<string>(type: "character varying(512)", maxLength: 512, nullable: false),
                    CreatedAt = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    ClosedAt = table.Column<DateTime>(type: "timestamp with time zone", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_StockCounts", x => x.Id);
                    table.ForeignKey(
                        name: "FK_StockCounts_Tenants_TenantId",
                        column: x => x.TenantId,
                        principalTable: "Tenants",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "StockCountRows",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uuid", nullable: false),
                    StockCountId = table.Column<Guid>(type: "uuid", nullable: false),
                    GroupKey = table.Column<string>(type: "character varying(800)", maxLength: 800, nullable: true),
                    Name = table.Column<string>(type: "character varying(512)", maxLength: 512, nullable: false),
                    Unit = table.Column<string>(type: "character varying(256)", maxLength: 256, nullable: true),
                    Quantity = table.Column<decimal>(type: "numeric(18,3)", precision: 18, scale: 3, nullable: true),
                    Price = table.Column<decimal>(type: "numeric(18,2)", precision: 18, scale: 2, nullable: true),
                    PriceTyped = table.Column<bool>(type: "boolean", nullable: false),
                    Edited = table.Column<bool>(type: "boolean", nullable: false),
                    MarketPrice = table.Column<decimal>(type: "numeric(18,2)", precision: 18, scale: 2, nullable: true),
                    ThirdPartyOwner = table.Column<string>(type: "character varying(512)", maxLength: 512, nullable: true),
                    BoughtQuantity = table.Column<decimal>(type: "numeric", nullable: true),
                    LastPurchaseOn = table.Column<DateOnly>(type: "date", nullable: true),
                    SupplierName = table.Column<string>(type: "character varying(512)", maxLength: 512, nullable: true),
                    Currency = table.Column<string>(type: "character varying(3)", maxLength: 3, nullable: false),
                    SourcePrice = table.Column<decimal>(type: "numeric", nullable: true),
                    NewerPrice = table.Column<decimal>(type: "numeric", nullable: true),
                    PriceJump = table.Column<bool>(type: "boolean", nullable: false),
                    CorrectionHint = table.Column<bool>(type: "boolean", nullable: false),
                    CreatedAt = table.Column<DateTime>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_StockCountRows", x => x.Id);
                    table.ForeignKey(
                        name: "FK_StockCountRows_StockCounts_StockCountId",
                        column: x => x.StockCountId,
                        principalTable: "StockCounts",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "StockCountPurchases",
                columns: table => new
                {
                    StockCountId = table.Column<Guid>(type: "uuid", nullable: false),
                    InvoiceLineId = table.Column<Guid>(type: "uuid", nullable: false),
                    RowId = table.Column<Guid>(type: "uuid", nullable: false),
                    IssueDate = table.Column<DateOnly>(type: "date", nullable: false),
                    AcquiredAt = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                    LineNumber = table.Column<int>(type: "integer", nullable: false),
                    InvoiceNumber = table.Column<string>(type: "character varying(256)", maxLength: 256, nullable: false),
                    SupplierName = table.Column<string>(type: "character varying(512)", maxLength: 512, nullable: false),
                    SupplierNip = table.Column<string>(type: "character varying(10)", maxLength: 10, nullable: false),
                    Quantity = table.Column<decimal>(type: "numeric", nullable: true),
                    PriceNet = table.Column<decimal>(type: "numeric", nullable: true),
                    PriceGross = table.Column<decimal>(type: "numeric", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_StockCountPurchases", x => new { x.StockCountId, x.InvoiceLineId });
                    table.ForeignKey(
                        name: "FK_StockCountPurchases_StockCountRows_RowId",
                        column: x => x.RowId,
                        principalTable: "StockCountRows",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateIndex(
                name: "IX_StockCountPurchases_RowId",
                table: "StockCountPurchases",
                column: "RowId");

            migrationBuilder.CreateIndex(
                name: "IX_StockCountRows_StockCountId",
                table: "StockCountRows",
                column: "StockCountId");

            migrationBuilder.CreateIndex(
                name: "IX_StockCounts_TenantId_CountDate",
                table: "StockCounts",
                columns: new[] { "TenantId", "CountDate" });
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "StockCountPurchases");

            migrationBuilder.DropTable(
                name: "StockCountRows");

            migrationBuilder.DropTable(
                name: "StockCounts");
        }
    }
}
