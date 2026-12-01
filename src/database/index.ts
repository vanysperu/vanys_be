import { Sequelize } from "sequelize";
import config from "../config/environments";
import { UserFactory, UserStatic } from "../api/modules/users/models/user.model";
import { TokenFactory, TokenStatic } from "../api/modules/token/models/token.model";
import { RoleFactory, RoleStatic } from "../api/modules/role/model/role.model";
import { UserRoleFactory, UserRoleStatic } from "../api/modules/user_role/models/user_role.model";
import { userHasManyTokens } from "./associations/user";
import { UserAndRoleManyToMany } from "./associations/user_role";

import { ModuleFactory, ModuleStatic } from "../api/modules/module/models/module.model";
import { ResourceFactory, ResourceStatic } from "../api/modules/resource/models/resource.model";
import { RolesResourcesFactory, RolesResourcesStatic } from "../api/modules/roles_resources/models/roles_resources.model";
import { moduleHasManyResources } from "./associations/module";
import { resourceHasManyChildren } from "./associations/resource";
import { CompanyFactory, CompanyStatic } from "../api/modules/company/model/company.model";
import {
  BusinessUnitFactory,
  BusinessUnitStatic,
} from "../api/modules/business_unit/models/business_unit.models";
import { companyHasManybusinessUnit } from "./associations/business_unit";
import { businessUnitHasManyUser } from "./associations/business_unit_user";
import { LogFactory, LogStatic } from "../api/modules/logs/model/log.model";
import {
  VariableGeneralFactory,
  VariableGeneralStatic,
} from "../api/modules/variable_general/models/variable_general.model";
import { ThemeFactory, ThemeStatic } from "../api/modules/theme/models/theme.model";
import { ClientFactory, ClientStatic } from "../api/modules/client/model/client.model";
import { ProductFactory, ProductStatic } from "../api/modules/product/model/product.model";
import {
  CustomizationTechniqueFactory,
  CustomizationTechniqueStatic,
} from "../api/modules/customization_technique/model/customization_technique.model";
import { QuotationFactory, QuotationStatic } from "../api/modules/quotation/model/quotation.model";
import { QuotationItemFactory, QuotationItemStatic } from "../api/modules/quotation/model/quotation_item.model";
import { QuotationMockupFactory, QuotationMockupStatic } from "../api/modules/quotation/model/quotation_mockup.model";
import { LoanFactory, LoanStatic } from "../api/modules/loan/model/loan.model";
import { LoanPaymentFactory, LoanPaymentStatic } from "../api/modules/loan/model/loan_payment.model";
import { TutorialProgressFactory, TutorialProgressStatic } from "../api/modules/tutorial/model/tutorial_progress.model";
import { quotationAssociations } from "./associations/quotation";
import { QuotationPaymentFactory, QuotationPaymentStatic } from "../api/modules/quotation/model/quotation_payment.model";
import { QuotationExpenseFactory, QuotationExpenseStatic } from "../api/modules/quotation/model/quotation_expense.model";
import { QuotationEventFactory, QuotationEventStatic } from "../api/modules/quotation/model/quotation_event.model";
import { quotationFlowAssociations } from "./associations/quotation_flow";
import { PurchaseOrderFactory, PurchaseOrderStatic } from "../api/modules/purchase_order/model/purchase_order.model";
import {
  PurchaseOrderItemFactory,
  PurchaseOrderItemStatic,
} from "../api/modules/purchase_order/model/purchase_order_item.model";
import { purchaseOrderAssociations } from "./associations/purchase_order";
import {
  PurchaseOrderItemPurchaseFactory,
  PurchaseOrderItemPurchaseStatic,
} from "../api/modules/purchase_order/model/purchase_order_item_purchase.model";
import { CashMovementFactory, CashMovementStatic } from "../api/modules/cash_movement/model/cash_movement.model";
import {
  MoneyCorrectionFactory,
  MoneyCorrectionStatic,
} from "../api/modules/money_correction/model/money_correction.model";
import { EmployeeDebtFactory, EmployeeDebtStatic } from "../api/modules/employee_debt/model/employee_debt.model";
import {
  EmployeeDebtPaymentFactory,
  EmployeeDebtPaymentStatic,
} from "../api/modules/employee_debt/model/employee_debt_payment.model";
import {
  EmployeeDebtPaymentAllocationFactory,
  EmployeeDebtPaymentAllocationStatic,
} from "../api/modules/employee_debt/model/employee_debt_payment_allocation.model";
import { employeeDebtAssociations } from "./associations/employee_debt";
import { ReminderFactory, ReminderStatic } from "../api/modules/reminder/model/reminder.model";
import { ApiKeyFactory, ApiKeyStatic } from "../api/modules/api_key/model/api_key.model";
import { ApiKeyCompanyFactory, ApiKeyCompanyStatic } from "../api/modules/api_key/model/api_key_company.model";
import { ProductColorFactory, ProductColorStatic } from "../api/modules/product/model/product_color.model";
import { ProductCodeFactory, ProductCodeStatic } from "../api/modules/product/model/product_code.model";
import { AdvertisementFactory, AdvertisementStatic } from "../api/modules/advertisement/model/advertisement.model";
import { InvoiceFactory, InvoiceStatic } from "../api/modules/invoice/model/invoice.model";
import { InvoiceFileFactory, InvoiceFileStatic } from "../api/modules/invoice/model/invoice_file.model";
import { InvoicePurchaseFactory, InvoicePurchaseStatic } from "../api/modules/invoice/model/invoice_purchase.model";
import { InvoiceExpenseFactory, InvoiceExpenseStatic } from "../api/modules/invoice/model/invoice_expense.model";
import {
  CompanyDriveConnectionFactory,
  CompanyDriveConnectionStatic,
} from "../api/modules/google_drive/model/company_drive_connection.model";
import { CompanyAssetFactory, CompanyAssetStatic } from "../api/modules/uploads/model/company_asset.model";
import { CashLedgerFactory, CashLedgerStatic } from "../api/modules/cash_closing/model/cash_ledger.model";
import {
  CashLedgerOpeningFactory,
  CashLedgerOpeningStatic,
} from "../api/modules/cash_closing/model/cash_ledger_opening.model";
import { CashPeriodFactory, CashPeriodStatic } from "../api/modules/cash_closing/model/cash_period.model";
import {
  CashPeriodBalanceFactory,
  CashPeriodBalanceStatic,
} from "../api/modules/cash_closing/model/cash_period_balance.model";
import { CashPeriodEventFactory, CashPeriodEventStatic } from "../api/modules/cash_closing/model/cash_period_event.model";
import {
  CashAdjustmentEntryFactory,
  CashAdjustmentEntryStatic,
} from "../api/modules/cash_closing/model/cash_adjustment_entry.model";
import { CashTransferFactory, CashTransferStatic } from "../api/modules/cash_transfer/model/cash_transfer.model";
import { EmailOutboxFactory, EmailOutboxStatic } from "../api/modules/email/model/email_outbox.model";
import { EmailDailyUsageFactory, EmailDailyUsageStatic } from "../api/modules/email/model/email_daily_usage.model";
import {
  PasswordResetTokenFactory,
  PasswordResetTokenStatic,
} from "../api/modules/auth/model/password_reset_token.model";
import {
  QuotationPublicLinkFactory,
  QuotationPublicLinkStatic,
} from "../api/modules/quotation/model/quotation_public_link.model";
import {
  ProductionWorkflowFactory,
  ProductionWorkflowStatic,
} from "../api/modules/production_workflow/model/production_workflow.model";
import {
  ProductionWorkflowStageFactory,
  ProductionWorkflowStageStatic,
} from "../api/modules/production_workflow/model/production_workflow_stage.model";
import {
  QuotationItemStageLogFactory,
  QuotationItemStageLogStatic,
} from "../api/modules/production_workflow/model/quotation_item_stage_log.model";
import { CompanyFeatureFactory, CompanyFeatureStatic } from "../api/modules/company_feature/model/company_feature.model";
import { SupplierFactory, SupplierStatic } from "../api/modules/supplier/model/supplier.model";
import {
  SupplierStockImportFactory,
  SupplierStockImportStatic,
  SupplierStockItemFactory,
  SupplierStockItemStatic,
  SupplierStockSourceFactory,
  SupplierStockSourceStatic,
} from "../api/modules/supplier_stock/model/supplier_stock.models";
import {
  WarehouseFactory,
  WarehouseStatic,
  DocumentSeriesFactory,
  DocumentSeriesStatic,
  StockLotFactory,
  StockLotStatic,
  StockDocumentFactory,
  StockDocumentStatic,
  StockDocumentLineFactory,
  StockDocumentLineStatic,
  StockMovementFactory,
  StockMovementStatic,
  StockBalanceFactory,
  StockBalanceStatic,
  StockCostFactory,
  StockCostStatic,
} from "../api/modules/inventory/model/inventory.models";
import {
  CompanySunatSettingsFactory,
  CompanySunatSettingsStatic,
  TransportVehicleFactory,
  TransportVehicleStatic,
  TransportDriverFactory,
  TransportDriverStatic,
  DispatchGuideFactory,
  DispatchGuideStatic,
  DispatchGuideLineFactory,
  DispatchGuideLineStatic,
  DispatchGuideTransportFactory,
  DispatchGuideTransportStatic,
  DispatchGuideRelatedDocumentFactory,
  DispatchGuideRelatedDocumentStatic,
  DispatchGuideFileFactory,
  DispatchGuideFileStatic,
} from "../api/modules/dispatch_guide/model/dispatch_guide.models";
import { PushSubscriptionFactory, PushSubscriptionStatic } from "../api/modules/push_notification/model/push_subscription.model";

export class DataBase {
  private static _instance: DataBase;
  public sequelize: Sequelize;
  private _config = config;

  public user: UserStatic;
  public token: TokenStatic;
  public role: RoleStatic;
  public userRole: UserRoleStatic;

  public module: ModuleStatic;
  public resource: ResourceStatic;
  public rolesResources: RolesResourcesStatic;

  public company: CompanyStatic;
  public business_unit: BusinessUnitStatic;

  public log: LogStatic;

  public variable_general: VariableGeneralStatic;

  public theme: ThemeStatic;

  public client: ClientStatic;
  public product: ProductStatic;
  public customization_technique: CustomizationTechniqueStatic;
  public quotation: QuotationStatic;
  public quotation_item: QuotationItemStatic;
  public quotation_mockup: QuotationMockupStatic;
  public loan: LoanStatic;
  public loan_payment: LoanPaymentStatic;
  public tutorial_progress: TutorialProgressStatic;
  public quotation_payment: QuotationPaymentStatic;
  public quotation_expense: QuotationExpenseStatic;
  public quotation_event: QuotationEventStatic;
  public purchase_order: PurchaseOrderStatic;
  public purchase_order_item: PurchaseOrderItemStatic;
  public purchase_order_item_purchase: PurchaseOrderItemPurchaseStatic;
  public cash_movement: CashMovementStatic;
  public money_correction: MoneyCorrectionStatic;
  public employee_debt: EmployeeDebtStatic;
  public employee_debt_payment: EmployeeDebtPaymentStatic;
  public employee_debt_payment_allocation: EmployeeDebtPaymentAllocationStatic;
  public reminder: ReminderStatic;
  public api_key: ApiKeyStatic;
  public api_key_company: ApiKeyCompanyStatic;
  public product_color: ProductColorStatic;
  public product_code: ProductCodeStatic;
  // Anuncios de la web (migración 20261106110000-create-advertisement.js).
  public advertisement: AdvertisementStatic;
  // Facturas y Drive por empresa (migración 20261107100000-create-invoices.js).
  public invoice: InvoiceStatic;
  public invoice_file: InvoiceFileStatic;
  // Compras que cubre cada factura de compra (20261108100000-invoice-purchases.js).
  public invoice_purchase: InvoicePurchaseStatic;
  // Gasto general de cada factura de gasto general (20261130110000-general-expense-invoices.js).
  public invoice_expense: InvoiceExpenseStatic;
  public company_drive_connection: CompanyDriveConnectionStatic;
  public company_asset: CompanyAssetStatic;
  // Cierre mensual de caja (migración 20261102100000-create-cash-closing.js).
  public cash_ledger: CashLedgerStatic;
  public cash_ledger_opening: CashLedgerOpeningStatic;
  public cash_period: CashPeriodStatic;
  public cash_period_balance: CashPeriodBalanceStatic;
  public cash_period_event: CashPeriodEventStatic;
  public cash_adjustment_entry: CashAdjustmentEntryStatic;
  // Transferencias entre cuentas (migración 20261110100000-create-cash-transfer.js).
  public cash_transfer: CashTransferStatic;
  // Cola de correos y enlaces de contraseña (migración
  // 20261113100000-email-outbox-and-password-links.js).
  public email_outbox: EmailOutboxStatic;
  public email_daily_usage: EmailDailyUsageStatic;
  public password_reset_token: PasswordResetTokenStatic;
  // Enlace público de cada cotización (migración 20261113110000-create-quotation-public-link.js).
  public quotation_public_link: QuotationPublicLinkStatic;
  // Flujo de producción por empresa (migración 20261113120000-create-production-workflow.js).
  public production_workflow: ProductionWorkflowStatic;
  public production_workflow_stage: ProductionWorkflowStageStatic;
  public quotation_item_stage_log: QuotationItemStageLogStatic;
  // Funcionalidades por empresa y proveedores (migración 20261114100000-create-company-feature-and-supplier.js).
  public company_feature: CompanyFeatureStatic;
  public supplier: SupplierStatic;
  // Stock de proveedores (migración 20261114110000-create-supplier-stock.js).
  public supplier_stock_source: SupplierStockSourceStatic;
  public supplier_stock_import: SupplierStockImportStatic;
  public supplier_stock_item: SupplierStockItemStatic;
  // Inventario (migración 20261114120000-create-inventory.js).
  public warehouse: WarehouseStatic;
  public document_series: DocumentSeriesStatic;
  public stock_lot: StockLotStatic;
  public stock_document: StockDocumentStatic;
  public stock_document_line: StockDocumentLineStatic;
  public stock_movement: StockMovementStatic;
  public stock_balance: StockBalanceStatic;
  public stock_cost: StockCostStatic;
  // Guía de remisión (migración 20261116100000-create-dispatch-guide.js).
  public company_sunat_settings: CompanySunatSettingsStatic;
  public transport_vehicle: TransportVehicleStatic;
  public transport_driver: TransportDriverStatic;
  public dispatch_guide: DispatchGuideStatic;
  public dispatch_guide_line: DispatchGuideLineStatic;
  public dispatch_guide_transport: DispatchGuideTransportStatic;
  public dispatch_guide_related_document: DispatchGuideRelatedDocumentStatic;
  public dispatch_guide_file: DispatchGuideFileStatic;
  // Notificaciones al teléfono (migración 20261118100000-create-push-subscription.js).
  public push_subscription: PushSubscriptionStatic;

  constructor() {
    this.sequelize = new Sequelize(
      this._config.PROY_BD!,
      this._config.PROY_BD_USER!,
      this._config.PROY_BD_PASS,
      {
        host: this._config.PROY_BD_HOST,
        // Sin PROY_BD_PORT, Number(undefined) era NaN y la conexión fallaba
        // con un error poco claro; en un hosting el puerto casi nunca se
        // configura porque siempre es el estándar.
        port: Number(this._config.PROY_BD_PORT) || 3306,
        logging: false,
        dialect: "mysql",
        // Pool chico a propósito: en un hosting compartido el usuario de
        // MySQL tiene un tope bajo de conexiones simultáneas. `acquire`
        // acota cuánto espera un request por una conexión libre antes de
        // fallar, en vez de quedarse colgado.
        pool: {
          max: 5,
          min: 0,
          idle: 10000,
          acquire: 30000,
        },
      }
    );

    this.company = CompanyFactory(this.sequelize);
    this.business_unit = BusinessUnitFactory(this.sequelize);

    this.user = UserFactory(this.sequelize);
    this.token = TokenFactory(this.sequelize);
    this.role = RoleFactory(this.sequelize);
    this.userRole = UserRoleFactory(this.sequelize);

    this.module = ModuleFactory(this.sequelize);
    this.resource = ResourceFactory(this.sequelize);
    this.rolesResources = RolesResourcesFactory(this.sequelize);

    this.log = LogFactory(this.sequelize);

    this.variable_general = VariableGeneralFactory(this.sequelize);

    this.theme = ThemeFactory(this.sequelize);

    this.client = ClientFactory(this.sequelize);
    this.product = ProductFactory(this.sequelize);
    this.customization_technique = CustomizationTechniqueFactory(this.sequelize);
    this.quotation = QuotationFactory(this.sequelize);
    this.quotation_item = QuotationItemFactory(this.sequelize);
    this.quotation_mockup = QuotationMockupFactory(this.sequelize);
    this.loan = LoanFactory(this.sequelize);
    this.loan_payment = LoanPaymentFactory(this.sequelize);
    this.tutorial_progress = TutorialProgressFactory(this.sequelize);
    this.quotation_payment = QuotationPaymentFactory(this.sequelize);
    this.quotation_expense = QuotationExpenseFactory(this.sequelize);
    this.quotation_event = QuotationEventFactory(this.sequelize);
    this.purchase_order = PurchaseOrderFactory(this.sequelize);
    this.purchase_order_item = PurchaseOrderItemFactory(this.sequelize);
    this.purchase_order_item_purchase = PurchaseOrderItemPurchaseFactory(this.sequelize);
    this.cash_movement = CashMovementFactory(this.sequelize);
    this.money_correction = MoneyCorrectionFactory(this.sequelize);
    this.employee_debt = EmployeeDebtFactory(this.sequelize);
    this.employee_debt_payment = EmployeeDebtPaymentFactory(this.sequelize);
    this.employee_debt_payment_allocation = EmployeeDebtPaymentAllocationFactory(this.sequelize);
    this.reminder = ReminderFactory(this.sequelize);
    this.api_key = ApiKeyFactory(this.sequelize);
    this.api_key_company = ApiKeyCompanyFactory(this.sequelize);
    this.product_color = ProductColorFactory(this.sequelize);
    this.product_code = ProductCodeFactory(this.sequelize);
    this.advertisement = AdvertisementFactory(this.sequelize);
    this.invoice = InvoiceFactory(this.sequelize);
    this.invoice_file = InvoiceFileFactory(this.sequelize);
    this.invoice_purchase = InvoicePurchaseFactory(this.sequelize);
    this.invoice_expense = InvoiceExpenseFactory(this.sequelize);
    this.company_drive_connection = CompanyDriveConnectionFactory(this.sequelize);
    this.company_asset = CompanyAssetFactory(this.sequelize);
    this.cash_ledger = CashLedgerFactory(this.sequelize);
    this.cash_ledger_opening = CashLedgerOpeningFactory(this.sequelize);
    this.cash_period = CashPeriodFactory(this.sequelize);
    this.cash_period_balance = CashPeriodBalanceFactory(this.sequelize);
    this.cash_period_event = CashPeriodEventFactory(this.sequelize);
    this.cash_adjustment_entry = CashAdjustmentEntryFactory(this.sequelize);
    this.cash_transfer = CashTransferFactory(this.sequelize);
    this.email_outbox = EmailOutboxFactory(this.sequelize);
    this.email_daily_usage = EmailDailyUsageFactory(this.sequelize);
    this.password_reset_token = PasswordResetTokenFactory(this.sequelize);
    this.quotation_public_link = QuotationPublicLinkFactory(this.sequelize);
    this.production_workflow = ProductionWorkflowFactory(this.sequelize);
    this.production_workflow_stage = ProductionWorkflowStageFactory(this.sequelize);
    this.quotation_item_stage_log = QuotationItemStageLogFactory(this.sequelize);
    this.company_feature = CompanyFeatureFactory(this.sequelize);
    this.supplier = SupplierFactory(this.sequelize);
    this.supplier_stock_source = SupplierStockSourceFactory(this.sequelize);
    this.supplier_stock_import = SupplierStockImportFactory(this.sequelize);
    this.supplier_stock_item = SupplierStockItemFactory(this.sequelize);
    this.warehouse = WarehouseFactory(this.sequelize);
    this.document_series = DocumentSeriesFactory(this.sequelize);
    this.stock_lot = StockLotFactory(this.sequelize);
    this.stock_document = StockDocumentFactory(this.sequelize);
    this.stock_document_line = StockDocumentLineFactory(this.sequelize);
    this.stock_movement = StockMovementFactory(this.sequelize);
    this.stock_balance = StockBalanceFactory(this.sequelize);
    this.stock_cost = StockCostFactory(this.sequelize);
    this.company_sunat_settings = CompanySunatSettingsFactory(this.sequelize);
    this.transport_vehicle = TransportVehicleFactory(this.sequelize);
    this.transport_driver = TransportDriverFactory(this.sequelize);
    this.dispatch_guide = DispatchGuideFactory(this.sequelize);
    this.dispatch_guide_line = DispatchGuideLineFactory(this.sequelize);
    this.dispatch_guide_transport = DispatchGuideTransportFactory(this.sequelize);
    this.dispatch_guide_related_document = DispatchGuideRelatedDocumentFactory(this.sequelize);
    this.dispatch_guide_file = DispatchGuideFileFactory(this.sequelize);
    this.push_subscription = PushSubscriptionFactory(this.sequelize);

    this.associations();
    this.connectDb();
  }

  public static get instance(): DataBase {
    return this._instance || (this._instance = new this());
  }

  private connectDb(): void {
    // El esquema (tablas) y los datos base se manejan con migraciones y
    // seeders formales de sequelize-cli (src/database/migrations/ y
    // src/database/seeders/), no con .sync()/seeders manuales aquí.
    // Ver: npx sequelize-cli db:migrate  /  npx sequelize-cli db:seed:all
    this.sequelize
      .authenticate()
      .then(() => {
        console.log("¡Conexión a la base de datos establecida!");
      })
      .catch((err: unknown) => console.log(err));
  }

  private associations(): void {
    userHasManyTokens({ user: this.user, token: this.token });
    UserAndRoleManyToMany({
      user: this.user,
      role: this.role,
      userRole: this.userRole,
    });

    moduleHasManyResources({
      module: this.module,
      resource: this.resource,
    });
    resourceHasManyChildren({ resource: this.resource });

    companyHasManybusinessUnit({
      business_unit: this.business_unit,
      company: this.company,
    });
    businessUnitHasManyUser({
      business_unit: this.business_unit,
      user: this.user,
    });

    quotationAssociations({
      client: this.client,
      product: this.product,
      customization_technique: this.customization_technique,
      quotation: this.quotation,
      quotation_item: this.quotation_item,
      business_unit: this.business_unit,
    });

    quotationFlowAssociations({
      production_workflow_stage: this.production_workflow_stage,
      quotation_item: this.quotation_item,
      quotation: this.quotation,
      quotation_payment: this.quotation_payment,
      quotation_expense: this.quotation_expense,
      quotation_event: this.quotation_event,
      quotation_mockup: this.quotation_mockup,
      user: this.user,
    });

    purchaseOrderAssociations({
      company: this.company,
      quotation: this.quotation,
      quotation_item: this.quotation_item,
      quotation_expense: this.quotation_expense,
      purchase_order: this.purchase_order,
      purchase_order_item: this.purchase_order_item,
      purchase_order_item_purchase: this.purchase_order_item_purchase,
      user: this.user,
    });

    employeeDebtAssociations({
      company: this.company,
      user: this.user,
      purchase_order_item_purchase: this.purchase_order_item_purchase,
      employee_debt: this.employee_debt,
      employee_debt_payment: this.employee_debt_payment,
      employee_debt_payment_allocation: this.employee_debt_payment_allocation,
      variable_general: this.variable_general,
    });
  }
}
