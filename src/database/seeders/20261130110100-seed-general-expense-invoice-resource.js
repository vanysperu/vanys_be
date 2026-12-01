"use strict";

// Facturas de gastos generales (pedido del usuario, 30-nov): botón "Factura"
// en una deuda manual a un trabajador (Deudas a personal) y en un egreso manual
// de Caja. Lo recibe quien ya registra facturas de compras
// (`invoice.link.button`) Y además registra deudas a personal o movimientos de
// Caja: así el Gestor que solo ve compras no gana un botón que no puede usar.
// El backend igual limita todo a su empresa y tienda.
// Se resuelve por CÓDIGO (el id es solo preferido). Idempotente.
const now = new Date();

const MODULE_CODE = "invoice";
const VIEW_CODE = "invoice.list";
const REQUIRED_CODE = "invoice.link.button";
const ANY_OF_CODES = ["employee_debt.create.button", "cash_movement.create.button"];

// [id preferido, type, code, name, route, verb]
const NEW_RESOURCES = [
  [375, "button", "invoice.generalExpense.link.button", "Factura de un gasto general", "/invoice/general-expense", "POST"],
];

const findIdByCode = async (queryInterface, table, code) => {
  const [rows] = await queryInterface.sequelize.query(`SELECT id FROM ${table} WHERE code = ?`, { replacements: [code] });
  return rows[0]?.id ?? null;
};

const grant = (queryInterface, resourceId) =>
  queryInterface.sequelize.query(
    `INSERT INTO roles_resources (role_id, resource_id, created_at)
     SELECT DISTINCT rr.role_id, :resourceId, NOW()
     FROM roles_resources rr
     INNER JOIN resources required ON required.id = rr.resource_id AND required.code = :requiredCode
     WHERE EXISTS (
             SELECT 1 FROM roles_resources ar
             INNER JOIN resources other ON other.id = ar.resource_id AND other.code IN (:anyOfCodes)
             WHERE ar.role_id = rr.role_id)
       AND NOT EXISTS (SELECT 1 FROM roles_resources x WHERE x.role_id = rr.role_id AND x.resource_id = :resourceId)`,
    { replacements: { resourceId, requiredCode: REQUIRED_CODE, anyOfCodes: ANY_OF_CODES } }
  );

module.exports = {
  async up(queryInterface) {
    const moduleId = await findIdByCode(queryInterface, "modules", MODULE_CODE);
    // Base sin el módulo de facturas: no hay dónde colgar el recurso.
    if (!moduleId) return;
    const parentId = await findIdByCode(queryInterface, "resources", VIEW_CODE);

    for (const [preferredId, type, code, name, route, verb] of NEW_RESOURCES) {
      if (!(await findIdByCode(queryInterface, "resources", code))) {
        const [taken] = await queryInterface.sequelize.query("SELECT 1 FROM resources WHERE id = ?", { replacements: [preferredId] });
        const row = {
          module_id: moduleId,
          parent_id: parentId,
          type,
          code,
          name,
          description: null,
          route,
          verb,
          icon: null,
          show_in_menu: false,
          position: preferredId,
          active: true,
          created_at: now,
        };
        await queryInterface.bulkInsert("resources", [taken.length > 0 ? row : { id: preferredId, ...row }]);
      }
      await grant(queryInterface, await findIdByCode(queryInterface, "resources", code));
    }
  },

  async down(queryInterface) {
    for (const [, , code] of NEW_RESOURCES) {
      const resourceId = await findIdByCode(queryInterface, "resources", code);
      if (!resourceId) continue;
      await queryInterface.bulkDelete("roles_resources", { resource_id: resourceId });
      await queryInterface.bulkDelete("resources", { id: resourceId });
    }
  },
};
