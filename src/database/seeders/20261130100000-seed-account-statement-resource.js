"use strict";

// Estado de cuenta en Excel (pedido del usuario, 30-nov): los movimientos de
// una cuenta (banco, Yape, Plin o Efectivo) en un rango de fechas, con el saldo
// al inicio, después de cada movimiento y al final. Botón en Caja → "Saldos de
// caja", junto a cada cuenta. Lo recibe quien ya ve los saldos de caja
// (`cash_closing.balances.button`): muestra los mismos saldos de toda la empresa.
// Se resuelve por CÓDIGO (el id es solo preferido). Idempotente.
const now = new Date();

const MODULE_CODE = "cash_movement";
const VIEW_CODE = "cash_movement.list";
const GRANT_LIKE = ["cash_closing.balances.button"];

// [id preferido, type, code, name, route, verb]
const NEW_RESOURCES = [
  [
    374,
    "button",
    "cash_movement.accountStatement.export.button",
    "Estado de cuenta en Excel",
    "/cash-movement/account-statement/export",
    "GET",
  ],
];

const findIdByCode = async (queryInterface, table, code) => {
  const [rows] = await queryInterface.sequelize.query(`SELECT id FROM ${table} WHERE code = ?`, { replacements: [code] });
  return rows[0]?.id ?? null;
};

const grantLike = (queryInterface, resourceId) =>
  queryInterface.sequelize.query(
    `INSERT INTO roles_resources (role_id, resource_id, created_at)
     SELECT DISTINCT rr.role_id, :resourceId, NOW()
     FROM roles_resources rr
     INNER JOIN resources existing ON existing.id = rr.resource_id AND existing.code IN (:likeCodes)
     WHERE NOT EXISTS (SELECT 1 FROM roles_resources x WHERE x.role_id = rr.role_id AND x.resource_id = :resourceId)`,
    { replacements: { resourceId, likeCodes: GRANT_LIKE } }
  );

module.exports = {
  async up(queryInterface) {
    const moduleId = await findIdByCode(queryInterface, "modules", MODULE_CODE);
    // Base sin el módulo de Caja: no hay dónde colgar el recurso.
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
      await grantLike(queryInterface, await findIdByCode(queryInterface, "resources", code));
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
