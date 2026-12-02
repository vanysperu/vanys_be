"use strict";

const { columnExists, constraintExists, indexExists } = require("../migration-helpers");

// Proveedor de cada compra de una orden de compra (pedido del usuario, 02-dic:
// "cuando tiene una orden de compra también debes poder seleccionar a qué
// proveedor le compraste"). Opcional: las compras ya registradas quedan sin
// proveedor. Los proveedores no se borran (se deshabilitan), así que la llave
// foránea es RESTRICT, igual que invoice.supplier_id.
module.exports = {
  async up(queryInterface) {
    const sequelize = queryInterface.sequelize;

    if (!(await columnExists(queryInterface, "purchase_order_item_purchase", "supplier_id"))) {
      await sequelize.query(
        "ALTER TABLE purchase_order_item_purchase ADD COLUMN supplier_id BIGINT NULL AFTER paid_by_user_id"
      );
    }
    if (!(await indexExists(queryInterface, "purchase_order_item_purchase", "idx_purchase_supplier"))) {
      await queryInterface.addIndex("purchase_order_item_purchase", { fields: ["supplier_id"], name: "idx_purchase_supplier" });
    }
    if (!(await constraintExists(queryInterface, "purchase_order_item_purchase", "fk_purchase_supplier"))) {
      await sequelize.query(
        "ALTER TABLE purchase_order_item_purchase ADD CONSTRAINT fk_purchase_supplier FOREIGN KEY (supplier_id) REFERENCES supplier(id) ON DELETE RESTRICT"
      );
    }
  },

  async down(queryInterface) {
    const sequelize = queryInterface.sequelize;
    if (await constraintExists(queryInterface, "purchase_order_item_purchase", "fk_purchase_supplier")) {
      await sequelize.query("ALTER TABLE purchase_order_item_purchase DROP FOREIGN KEY fk_purchase_supplier");
    }
    if (await indexExists(queryInterface, "purchase_order_item_purchase", "idx_purchase_supplier")) {
      await queryInterface.removeIndex("purchase_order_item_purchase", "idx_purchase_supplier");
    }
    if (await columnExists(queryInterface, "purchase_order_item_purchase", "supplier_id")) {
      await sequelize.query("ALTER TABLE purchase_order_item_purchase DROP COLUMN supplier_id");
    }
  },
};
