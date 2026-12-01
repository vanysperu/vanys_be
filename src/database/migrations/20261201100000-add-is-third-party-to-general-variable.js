"use strict";

const { columnExists } = require("../migration-helpers");

const COLUMN = "is_third_party";

// Pedido explícito del usuario (30-nov): "cambia el sistema para que calcule solo
// el IGV que falta pagar". Grulla Azul cobró un tiempo en la cuenta de BEQ (otra
// empresa, otro RUC): lo que entró ahí lo facturó BEQ y BEQ pagó ese IGV. Una
// cuenta de pago marcada "de otra empresa" no cuenta para el IGV estimado de la
// empresa (ver cash_movement/services/shared/period_finance.ts). Solo lo usan las
// cuentas de pago (category = "payment_account"). Nace en false: los números de
// hoy no cambian hasta que alguien marque una cuenta.
module.exports = {
  async up(queryInterface, Sequelize) {
    if (await columnExists(queryInterface, "general_variable", COLUMN)) return;
    await queryInterface.addColumn("general_variable", COLUMN, {
      type: Sequelize.BOOLEAN,
      allowNull: false,
      defaultValue: false,
    });
  },

  async down(queryInterface) {
    if (!(await columnExists(queryInterface, "general_variable", COLUMN))) return;
    await queryInterface.removeColumn("general_variable", COLUMN);
  },
};
