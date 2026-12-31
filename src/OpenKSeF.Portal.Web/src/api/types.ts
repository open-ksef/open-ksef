export interface TenantResponse {
  id: string
  nip: string
  displayName: string | null
  notificationEmail: string | null
  createdAt: string
  role: TenantRole
  permissions: string[]
  notificationsEnabled: boolean
}

export type TenantRole = 'Owner' | 'Administrator' | 'Accountant' | 'Employee'

export interface TenantMemberResponse {
  userId: string
  displayName: string | null
  email: string | null
  role: TenantRole
  createdAt: string
  receivesCompanyNotificationEmail?: boolean
}

export interface TenantHistoryEventResponse {
  id: string
  occurredAt: string
  action: string
  actor: string | null
  actorDeleted: boolean
  targetName: string | null
  targetEmail: string | null
  target: string | null
}

export interface TenantHistoryPageResponse {
  items: TenantHistoryEventResponse[]
  hasMore: boolean
}

export interface CreateInviteRequest {
  email: string
  role: TenantRole
}

export interface CreateInviteResponse {
  status: 'granted' | 'pending'
  displayName?: string | null
  inviteId?: string | null
  link?: string | null
  expiresAt?: string | null
  emailSent?: boolean | null
}

export interface TenantInviteResponse {
  id: string
  email: string
  role: TenantRole
  invitedByName: string | null
  createdAt: string
  expiresAt: string
  isExpired: boolean
}

export interface InviteLinkResponse {
  link: string
  expiresAt: string
  emailSent: boolean
}

export interface AcceptInviteResponse {
  tenantId: string
  displayName: string
  role: TenantRole
}

export interface CreateTenantRequest {
  nip: string
  displayName?: string | null
  notificationEmail?: string | null
}

export interface ClaimTenantRequest {
  nip: string
  token: string
}

export interface UpdateTenantRequest {
  displayName?: string | null
  notificationEmail?: string | null
}

export interface InvoiceLineResponse {
  lineNumber: number
  name: string | null
  unit: string | null
  quantity: number | null
  unitPriceNet: number | null
  unitPriceGross: number | null
  amountNet: number | null
  amountGross: number | null
  amountVat: number | null
  vatRate: string | null
}

export interface InvoiceResponse {
  id: string
  ksefInvoiceNumber: string
  ksefReferenceNumber: string
  invoiceNumber: string | null
  vendorName: string
  vendorNip: string
  buyerName: string | null
  buyerNip: string | null
  amountNet: number
  amountVat: number
  amountGross: number
  currency: string
  issueDate: string
  acquisitionDate: string | null
  invoiceType: string | null
  firstSeenAt: string
  isPaid: boolean
  paidAt: string | null
  paidByName?: string | null
  paidBySeller?: boolean
  hasXml: boolean
  verificationUrl?: string | null
  vendorBankAccount?: string | null
  lines?: InvoiceLineResponse[] | null
  dueDate?: string | null
  isOverdue?: boolean
  direction?: 'Received' | 'Issued' | null
  buyerIdType?: string | null
  buyerForeignId?: string | null
}

export interface TransferDetailsResponse {
  recipientName: string
  recipientAccount: string | null
  recipientNip: string
  amount: number
  currency: string
  title: string
  transferText: string
  qrCodeBase64: string | null
  qrMessage: string | null
}

export interface PagedResult<T> {
  items: T[]
  page: number
  pageSize: number
  totalCount: number
  totalPages: number
}

export type CredentialType = 'Token' | 'Certificate'

export interface CredentialStatusResponse {
  exists: boolean
  credentialType: CredentialType | null
  updatedAt: string | null
  certificateValidTo?: string | null
}

export interface TenantCredentialStatusResponse {
  tenantId: string
  tenantDisplayName: string
  hasCredential: boolean
  credentialType: CredentialType | null
  lastUpdatedAt: string | null
}

export interface TenantManualSyncResponse {
  tenantId: string
  fetchedInvoices: number
  newInvoices: number
  syncedAtUtc: string
  failedDownloads?: number
  queuedDownloads?: number
  erroredDownloads?: number
  issuedFetchedInvoices?: number
  issuedNewInvoices?: number
}

export interface TenantSyncStatusResponse {
  tenantId: string
  state: 'idle' | 'waiting' | 'running' | 'succeeded' | 'failed'
  fullResync: boolean
  startedAtUtc: string | null
  finishedAtUtc: string | null
  result: TenantManualSyncResponse | null
  errorStatus: number | null
  error: string | null
  lastSuccessfulSyncUtc: string | null
}

export interface DeviceTokenResponse {
  id: string
  token: string
  platform: number
  tenantId: string | null
  createdAt: string
  updatedAt: string
}

export interface OnboardingStatusResponse {
  isComplete: boolean
  hasTenant: boolean
  hasCredential: boolean
  firstTenantId: string | null
}

export interface TenantDashboardSummaryResponse {
  tenantId: string
  nip: string
  displayName: string | null
  lastSyncedAt: string | null
  lastSuccessfulSync: string | null
  totalInvoices: number
  invoicesLast7Days: number
  invoicesLast30Days: number
  syncStatus: 'Success' | 'Warning' | 'Error' | string
  syncProblem?: 'NoCredential' | 'NeverSynced' | 'Failed' | null
  lastSyncErrorCategory?: string | null
  lastSyncErrorMessage?: string | null
  lastSyncErrorAt?: string | null
  lastSyncErrorCredentialCause?: boolean
}

export type KsefEnvironment = 'test' | 'demo' | 'production'

export type VatRateCode = '23' | '8' | '5' | '0 KR' | 'zw' | 'np I' | 'np II'

export type BuyerKind = 'Company' | 'Person' | 'Foreign'

export type BuyerIdType = 'VatUe' | 'Other' | 'None'

export type PaymentMethod = 'Transfer' | 'Cash' | 'Card'

export type ExemptionBasisKind = 'Act' | 'Directive' | 'Other'

export type IssuedInvoiceStatus = 'Draft' | 'Sending' | 'Accepted' | 'Rejected' | 'Issued'

export type IssuedInvoiceType = 'VAT' | 'KOR' | 'ZAL' | 'ROZ' | 'KOR_ZAL' | 'KOR_ROZ' | 'PRO'

export type CorrectionMode = 'Edit' | 'ToZero' | 'WrongBuyerId'

export type CorrectionType = 1 | 2 | 3

export interface ValidationIssue {
  code: string
  field: string | null
  message: string
}

export interface ValidationEnvelope {
  errors: ValidationIssue[]
  warnings: ValidationIssue[]
}

export interface SellerProfileRequest {
  legalName: string | null
  addressLine1: string | null
  addressLine2: string | null
  bankAccount: string | null
  cashAccounting: boolean
  numberingPattern: string | null
  nextNumber?: number | null
  nextNumberPeriod?: string | null
  correctionNumberingPattern?: string | null
  correctionNextNumber?: number | null
  correctionNextNumberPeriod?: string | null
  advanceNumberingPattern?: string | null
  advanceNextNumber?: number | null
  advanceNextNumberPeriod?: string | null
  proformaNumberingPattern?: string | null
  proformaNextNumber?: number | null
  proformaNextNumberPeriod?: string | null
  bankSwift?: string | null
  bankName?: string | null
  foreignBankAccount?: string | null
  foreignBankSwift?: string | null
  foreignBankName?: string | null
}

export interface SellerProfileResponse {
  legalName: string | null
  addressLine1: string | null
  addressLine2: string | null
  bankAccount: string | null
  cashAccounting: boolean
  numberingPattern: string
  nextNumber: number
  nextNumberPeriod: string
  nip: string
  isComplete: boolean
  nextNumberPreview: string
  ksefEnvironment: KsefEnvironment
  bankSwift?: string | null
  bankName?: string | null
  foreignBankAccount?: string | null
  foreignBankSwift?: string | null
  foreignBankName?: string | null
  correctionNumberingPattern?: string
  correctionNextNumber?: number
  correctionNextNumberPeriod?: string
  correctionNextNumberPreview?: string
  advanceNumberingPattern?: string
  advanceNextNumber?: number
  advanceNextNumberPeriod?: string
  advanceNextNumberPreview?: string
  proformaNumberingPattern?: string
  proformaNextNumber?: number
  proformaNextNumberPeriod?: string
  proformaNextNumberPreview?: string
}

export interface NipLookupResponse {
  nip: string
  name: string
  addressLine1: string | null
  addressLine2: string | null
  vatStatus: string
  bankAccounts: string[]
}

export interface IssuedInvoiceBuyer {
  kind: BuyerKind
  nip: string | null
  name: string | null
  addressLine1: string | null
  addressLine2: string | null
  countryCode?: string | null
  idType?: BuyerIdType | null
  foreignId?: string | null
}

export interface ExemptionBasis {
  kind: ExemptionBasisKind
  text: string | null
}

export interface IssuedInvoiceLineRequest {
  name: string | null
  unit: string | null
  quantity: number
  unitNetPrice: number
  vatRate: VatRateCode | null
}

export interface IssuedInvoiceDraftRequest {
  buyer: IssuedInvoiceBuyer | null
  issueDate: string | null
  saleDate: string | null
  dueDate: string | null
  paymentMethod: PaymentMethod | null
  splitPayment: boolean
  exemptionBasis: ExemptionBasis | null
  lines: IssuedInvoiceLineRequest[] | null
  currency?: string | null
  exchangeRate?: number | null
  exchangeRateDate?: string | null
}

export interface IssuedInvoiceSeller {
  nip: string
  name: string | null
  addressLine1: string | null
  addressLine2: string | null
  bankAccount: string | null
  cashAccounting: boolean
  iban?: string | null
  swift?: string | null
  bankName?: string | null
}

export interface IssuedInvoiceLineResponse {
  lineNo: number
  name: string
  unit: string
  quantity: number
  unitNetPrice: number
  vatRate: VatRateCode
  netAmount: number
  vatAmount: number
  baseLineNo?: number | null
}

export interface CorrectionLineRequest extends IssuedInvoiceLineRequest {
  baseLineNo?: number | null
}

export interface CorrectionDraftRequest {
  issueDate?: string | null
  dueDate?: string | null
  paymentMethod?: PaymentMethod | null
  correctionReason?: string | null
  correctionType?: CorrectionType | 0 | null
  buyer?: IssuedInvoiceBuyer | null
  lines?: CorrectionLineRequest[] | null
  advanceAmount?: number | null
}

export interface AdvanceDraftRequest {
  buyer?: IssuedInvoiceBuyer | null
  issueDate?: string | null
  paymentDate?: string | null
  advanceAmount?: number | null
  paymentMethod?: PaymentMethod | null
  currency?: string | null
  exchangeRate?: number | null
  exchangeRateDate?: string | null
  exemptionBasis?: ExemptionBasis | null
  lines?: IssuedInvoiceLineRequest[] | null
}

export interface FinalDraftRequest {
  issueDate?: string | null
  saleDate?: string | null
  dueDate?: string | null
  paymentMethod?: PaymentMethod | null
  splitPayment?: boolean | null
  exchangeRate?: number | null
  exchangeRateDate?: string | null
  exemptionBasis?: ExemptionBasis | null
  lines?: IssuedInvoiceLineRequest[] | null
}

export interface AdvanceInvoiceRef {
  id: string
  number: string | null
  ksefNumber: string | null
}

export interface OrderChain {
  orderValue: number
  advances: IssuedInvoiceCorrectionItem[]
  final: IssuedInvoiceCorrectionItem | null
  corrections: IssuedInvoiceCorrectionItem[]
  remaining: number
  openDocumentId: string | null
}

export interface IssuedInvoiceRef {
  id: string
  number: string | null
  ksefNumber: string | null
  issueDate: string
  invoiceType: IssuedInvoiceType
}

export interface CorrectionRow {
  rowNo: number
  isBefore: boolean
  baseLineNo?: number | null
  name: string
  unit: string
  quantity: number
  unitNetPrice: number
  vatRate: VatRateCode
  netAmount: number
}

export interface IssuedInvoiceCurrentState {
  lines: IssuedInvoiceLineResponse[]
  vatSummary: VatSummaryRow[]
  totalNet: number
  totalVat: number
  totalGross: number
  buyer: IssuedInvoiceBuyer
  isZero: boolean
  advanceAmount?: number | null
}

export interface IssuedInvoiceCorrectionItem {
  id: string
  number: string | null
  invoiceType: IssuedInvoiceType
  status: IssuedInvoiceStatus
  issueDate: string
  totalGross: number
}

export interface VatSummaryRow {
  vatRate: VatRateCode
  net: number
  vat: number
}

export interface IssuedInvoiceKsef {
  environment: KsefEnvironment
  ksefNumber: string | null
  acceptedAt: string | null
  statusCode: number | null
  statusMessage: string | null
  statusDetails: string | null
  lastError: string | null
  verificationUrl: string | null
  hasUpo: boolean
  duplicateKsefNumber: string | null
  acceptedOn: string | null
  upoUnavailable: boolean
}

export interface IssuedInvoiceResponse {
  id: string
  status: IssuedInvoiceStatus
  number: string | null
  seller: IssuedInvoiceSeller
  buyer: IssuedInvoiceBuyer
  issueDate: string
  saleDate: string
  dueDate: string
  paymentMethod: PaymentMethod
  splitPayment: boolean
  exemptionBasis: ExemptionBasis | null
  lines: IssuedInvoiceLineResponse[]
  vatSummary: VatSummaryRow[]
  totalNet: number
  totalVat: number
  totalGross: number
  currency: string
  ksef: IssuedInvoiceKsef
  warnings: ValidationIssue[]
  createdAt: string
  updatedAt: string
  issuedAt: string | null
  exchangeRate?: number | null
  exchangeRateDate?: string | null
  version: number
  sellerVersion: number
  invoiceType?: IssuedInvoiceType
  correctedInvoice?: IssuedInvoiceRef | null
  correctionReason?: string | null
  correctionType?: CorrectionType | null
  correctionRows?: CorrectionRow[] | null
  buyerBefore?: IssuedInvoiceBuyer | null
  currentState?: IssuedInvoiceCurrentState | null
  corrections?: IssuedInvoiceCorrectionItem[] | null
  openCorrectionId?: string | null
  orderChainId?: string | null
  advanceAmount?: number | null
  amountBefore?: number | null
  advanceInvoices?: AdvanceInvoiceRef[] | null
  chain?: OrderChain | null
  proforma?: IssuedInvoiceCorrectionItem | null
  convertedTo?: IssuedInvoiceCorrectionItem | null
}

export interface ExchangeRateProposalResponse {
  currency: string
  rate: number | null
  tableDate: string | null
}

export interface IssuedInvoiceListItemResponse {
  id: string
  status: IssuedInvoiceStatus
  number: string | null
  buyerName: string | null
  buyerNip: string | null
  issueDate: string
  dueDate: string
  totalNet: number
  totalGross: number
  currency: string
  ksefNumber: string | null
  needsAttention: boolean
  buyerCountryCode?: string | null
  buyerIdType?: BuyerIdType | null
  buyerForeignId?: string | null
  invoiceType?: IssuedInvoiceType
}

export interface IssuedFeedItemResponse extends Omit<IssuedInvoiceListItemResponse, 'dueDate'> {
  source: 'OpenKSeF' | 'External'
  dueDate: string | null
}

export interface RecentBuyerResponse {
  buyer: IssuedInvoiceBuyer
  lastIssueDate: string
}

export interface LineSuggestionResponse {
  name: string
  unit: string
  unitNetPrice: number
  vatRate: VatRateCode
}

export interface InvoiceTemplateRequest {
  name: string | null
}

export interface InvoiceTemplateResponse {
  id: string
  name: string
  buyer: IssuedInvoiceBuyer
  currency: string
  paymentDays: number
  lineCount: number
  createdAt: string
}

export type PriceBasis = 'Net' | 'Gross'

export interface CreateStockCountRequest {
  countDate: string
  days: number
  priceBasis: PriceBasis
}

export interface UpdateStockCountRequest {
  priceBasis?: PriceBasis
  companyName?: string
}

export interface CreateStockCountRowRequest {
  id?: string
  name: string
  unit: string
  quantity: number
  price?: number | null
  thirdPartyOwner?: string | null
}

export interface UpdateStockCountRowRequest {
  quantity?: number | null
  name?: string
  unit?: string
  price?: number | null
  marketPrice?: number | null
  thirdPartyOwner?: string
}

export interface StockCountListItemResponse {
  id: string
  countDate: string
  status: 'Draft' | 'Closed'
  createdAt: string
  itemCount: number
  unmarkedCount: number
  total: number
}

export interface StockCountRowResponse {
  id: string
  groupKey: string | null
  isManual: boolean
  name: string
  unit: string | null
  quantity: number | null
  boughtQuantity: number | null
  price: number | null
  priceTyped: boolean
  marketPrice: number | null
  valuationPrice: number | null
  value: number | null
  currency: string
  originalPrice: number | null
  lastPurchaseOn: string | null
  supplierName: string | null
  thirdPartyOwner: string | null
  priceJump: boolean
  correctionHint: boolean
  newerPrice: number | null
  createdAt: string
}

export interface StockCountResponse extends StockCountListItemResponse {
  days: number
  priceBasis: PriceBasis
  companyName: string
  nip: string
  closedAt: string | null
  rows: StockCountRowResponse[]
}

export interface StockCountPurchaseResponse {
  issueDate: string
  invoiceNumber: string
  supplierName: string
  quantity: number | null
  unitPrice: number | null
  currency: string
}

export interface StockCountNoticeInvoiceResponse {
  ksefInvoiceNumber: string
  invoiceNumber: string | null
  supplierName: string
  issueDate: string
}

export interface StockCountNoticesResponse {
  oldestInvoiceDate: string | null
  corrections: StockCountNoticeInvoiceResponse[]
  notLoaded: StockCountNoticeInvoiceResponse[]
  negativeLines: { lineCount: number; invoices: StockCountNoticeInvoiceResponse[] }
}
