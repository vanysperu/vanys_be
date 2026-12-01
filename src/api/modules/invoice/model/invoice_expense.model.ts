import { BuildOptions, DataTypes, Model, Sequelize } from "sequelize";

// Gasto general que cubre una factura (pedido del usuario, 30-nov): una deuda
// manual a un trabajador (pagó con su plata, p. ej. una cena con
// inversionistas) o un egreso manual de Caja. Una factura → un gasto, y cada
// gasto a lo sumo en una factura. Migración 20261130110000-general-expense-invoices.js.
export interface InvoiceExpenseAttributes {
  id: number;
  invoice_id: number;
  company_id: number;
  // Uno de los dos.
  employee_debt_id: number | null;
  cash_movement_id: number | null;
  created_by: number | null;
  created_at: Date;
  updated_by: number | null;
  updated_at: Date | null;
}

export interface InvoiceExpenseModel extends Model<InvoiceExpenseAttributes>, InvoiceExpenseAttributes {}

export class InvoiceExpense extends Model<InvoiceExpenseAttributes, InvoiceExpenseModel> {}

export type InvoiceExpenseStatic = typeof Model & {
  new (values?: object, options?: BuildOptions): InvoiceExpenseModel;
};

export function InvoiceExpenseFactory(sequelize: Sequelize): InvoiceExpenseStatic {
  return <InvoiceExpenseStatic>sequelize.define(
    "invoice_expense",
    {
      id: { type: DataTypes.BIGINT, allowNull: false, primaryKey: true, autoIncrement: true },
      invoice_id: { type: DataTypes.BIGINT, allowNull: false, unique: true },
      company_id: { type: DataTypes.BIGINT, allowNull: false },
      employee_debt_id: { type: DataTypes.BIGINT, allowNull: true, unique: true },
      cash_movement_id: { type: DataTypes.BIGINT, allowNull: true, unique: true },
      created_by: { type: DataTypes.BIGINT, allowNull: true },
      created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
      updated_by: { type: DataTypes.BIGINT, allowNull: true },
      updated_at: { type: DataTypes.DATE, allowNull: true },
    },
    { tableName: "invoice_expense", timestamps: false }
  );
}
