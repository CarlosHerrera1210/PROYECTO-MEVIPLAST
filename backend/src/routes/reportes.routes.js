const { Router } = require("express");
const controller = require("../controllers/reportes.controller");
const { verificarToken, verificarRol } = require("../middlewares/auth.middleware");

const router = Router();

router.use(verificarToken, verificarRol("admin", "supervisor"));
// CR-021: las ventas (dinero, precios y clientes) son del administrador; el supervisor ve producción y rendimiento
const soloAdmin = verificarRol("admin");

router.get("/produccion", controller.produccion);
router.get("/produccion/detalle", controller.detalleProduccion);
router.get("/produccion/detalle/excel", controller.excelProduccion);
router.get("/produccion/detalle/pdf", controller.pdfProduccion);
router.get("/ventas", soloAdmin, controller.ventas);
router.get("/ventas/detalle", soloAdmin, controller.detalleVentas);
router.get("/ventas/detalle/excel", soloAdmin, controller.excelVentas);
router.get("/ventas/detalle/pdf", soloAdmin, controller.pdfVentas);
router.get("/rendimiento", controller.rendimiento);
router.get("/rendimiento/excel", controller.excelRendimiento);
router.get("/rendimiento/pdf", controller.pdfRendimiento);
router.get("/diario", controller.diario);
router.get("/inventario", controller.inventario);
router.get("/auditoria", verificarRol("admin"), controller.auditoria);

module.exports = router;
