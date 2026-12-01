"use strict";

const { columnExists, indexExists } = require("../migration-helpers");

const COLUMN = "expiry_alert_sent_for";
const INDEX = "idx_quotation_status_valid_until";

// Aviso "mañana vence la cotización" (pedido del usuario, 30-nov): cada empresa
// puede activarlo en Documentos de la empresa. expiry_alert_sent_for guarda para
// qué fecha de vigencia (valid_until) ya se avisó: si la vigencia cambia (se
// recalcula, se resetea o vuelve a Pendiente) se puede avisar de nuevo, pero
// nunca dos veces por la misma fecha.
// El índice (status, valid_until) lo usan este aviso y el job que vence las
// cotizaciones: los dos buscan "pendientes con tal fecha de vigencia".
module.exports = {
  async up(queryInterface, Sequelize) {
    if (!(await columnExists(queryInterface, "quotation", COLUMN))) {
      await queryInterface.addColumn("quotation", COLUMN, {
        type: Sequelize.DATEONLY,
        allowNull: true,
        defaultValue: null,
        after: "valid_until",
      });
    }
    if (!(await indexExists(queryInterface, "quotation", INDEX))) {
      await queryInterface.addIndex("quotation", { fields: ["status", "valid_until"], name: INDEX });
    }
  },

  async down(queryInterface) {
    if (await indexExists(queryInterface, "quotation", INDEX)) await queryInterface.removeIndex("quotation", INDEX);
    if (await columnExists(queryInterface, "quotation", COLUMN)) await queryInterface.removeColumn("quotation", COLUMN);
  },
};
