"use strict";

// "No se consiguió la factura" (pedido del usuario, 29-nov): dos botones del
// módulo Facturas.
//   - en la bandeja "Compras sin factura", para una compra;
//   - en una factura de compra sin archivo ("Falta subir"), para toda la factura.
// Los recibe quien ya puede registrar facturas de compras (`invoice.link.button`):
// Gestor incluido, siempre limitado a su tienda por el backend.
// Se resuelve por CÓDIGO (los ids son solo preferidos). Idempotente.
const now = new Date();

const MODULE_CODE = "invoice";
const VIEW_CODE = "invoice.list";
const GRANT_LIKE = ["invoice.link.button"];

// [id preferido, type, code, name, route, verb]
const NEW_RESOURCES = [
  [
    372,
    "button",
    "invoice.purchaseNotObtained.button",
    "Compra: no se consiguió la factura",
    "/invoice/pending-purchases/*/not-obtained",
    "PUT",
  ],
  [373, "button", "invoice.notObtained.button", "Factura sin archivo: no se consiguió", "/invoice/*/not-obtained", "PUT"],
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
    // Base sin el módulo de facturas: no hay dónde colgar los recursos.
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
