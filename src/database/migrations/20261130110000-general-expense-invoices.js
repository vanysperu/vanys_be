"use strict";

const { columnExists, tableExists } = require("../migration-helpers");

// Facturas de gastos generales (pedido del usuario, 30-nov): una cena con
// inversionistas que pagó un trabajador (deuda manual) o un egreso manual de
// Caja pueden llevar su factura, igual que una compra de una orden.
//   - invoice.quotation_id pasa a ser opcional: una factura de gasto general no
//     es de ninguna cotización (las de compra y las emitidas la siguen teniendo).
//   - invoice.counts_for_igv: si su IGV se resta del IGV a pagar que estima
//     Caja. Se elige en cada factura de gasto general (algunos gastos de
//     representación no son crédito fiscal); las de compra siempre cuentan.
//   - invoice_expense: a qué gasto general pertenece (una factura, un gasto).
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.changeColumn("invoice", "quotation_id", { type: Sequelize.BIGINT, allowNull: true });

    if (!(await columnExists(queryInterface, "invoice", "counts_for_igv"))) {
      await queryInterface.addColumn("invoice", "counts_for_igv", {
        type: Sequelize.BOOLEAN,
        allowNull: false,
        defaultValue: true,
        after: "total",
      });
    }

    if (await tableExists(queryInterface, "invoice_expense")) return;
    await queryInterface.createTable("invoice_expense", {
      id: { type: Sequelize.BIGINT, allowNull: false, primaryKey: true, autoIncrement: true },
      invoice_id: { type: Sequelize.BIGINT, allowNull: false, unique: true },
      company_id: { type: Sequelize.BIGINT, allowNull: false },
      // Uno de los dos: la deuda manual a un trabajador o el egreso manual de Caja.
      employee_debt_id: { type: Sequelize.BIGINT, allowNull: true, unique: true },
      cash_movement_id: { type: Sequelize.BIGINT, allowNull: true, unique: true },
      created_by: { type: Sequelize.BIGINT, allowNull: true },
      created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.NOW },
      updated_by: { type: Sequelize.BIGINT, allowNull: true },
      updated_at: { type: Sequelize.DATE, allowNull: true },
    });
    await queryInterface.addConstraint("invoice_expense", {
      fields: ["invoice_id"],
      type: "foreign key",
      name: "fk_invoice_expense_invoice_id",
      references: { table: "invoice", field: "id" },
      onDelete: "CASCADE",
      onUpdate: "CASCADE",
    });
    await queryInterface.addConstraint("invoice_expense", {
      fields: ["company_id"],
      type: "foreign key",
      name: "fk_invoice_expense_company_id",
      references: { table: "company", field: "id" },
      onDelete: "CASCADE",
      onUpdate: "CASCADE",
    });
    await queryInterface.addConstraint("invoice_expense", {
      fields: ["employee_debt_id"],
      type: "foreign key",
      name: "fk_invoice_expense_employee_debt_id",
      references: { table: "employee_debt", field: "id" },
      onDelete: "CASCADE",
      onUpdate: "CASCADE",
    });
    await queryInterface.addConstraint("invoice_expense", {
      fields: ["cash_movement_id"],
      type: "foreign key",
      name: "fk_invoice_expense_cash_movement_id",
      references: { table: "cash_movement", field: "id" },
      onDelete: "CASCADE",
      onUpdate: "CASCADE",
    });
    // Listados por empresa (las búsquedas por gasto usan los índices únicos).
    await queryInterface.addIndex("invoice_expense", { fields: ["company_id"], name: "idx_invoice_expense_company" });
  },

  async down(queryInterface, Sequelize) {
    // Las facturas de gastos generales no tienen cotización: se borran antes de
    // volver a exigirla (su archivo en Drive se conserva, como siempre).
    if (await tableExists(queryInterface, "invoice_expense")) {
      await queryInterface.sequelize.query(
        "DELETE i FROM invoice i INNER JOIN invoice_expense ie ON ie.invoice_id = i.id"
      );
      await queryInterface.dropTable("invoice_expense");
    }
    await queryInterface.sequelize.query("DELETE FROM invoice WHERE quotation_id IS NULL");
    if (await columnExists(queryInterface, "invoice", "counts_for_igv")) {
      await queryInterface.removeColumn("invoice", "counts_for_igv");
    }
    await queryInterface.changeColumn("invoice", "quotation_id", { type: Sequelize.BIGINT, allowNull: false });
  },
};
