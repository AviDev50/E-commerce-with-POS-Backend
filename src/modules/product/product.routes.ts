import { Router } from "express";
import * as productController from "./product.controller.js";
import { verifyToken } from "../../middlewares/auth.middleware.js";
import { checkPermission } from "../../middlewares/permission.middleware.js";
import { optionalAuth } from "../../middlewares/optionalAuth.middleware.js";
import { upload } from "../../middlewares/upload.middleware.js";

const router = Router();

router.get(
  "/pos/search",
  verifyToken,
  checkPermission("product:view:pos"),
  productController.getProductsForPos,
);

// Public — customer also see
router.get("/", optionalAuth, productController.getAllProducts);
router.get(
  "/:id/variants",
  optionalAuth,
  productController.getVariantsByProduct,
);
router.get("/:id", productController.getProductById);

// Protected — staff only
router.post(
  "/",
  verifyToken,
  checkPermission("product:create"),
  upload.array("images", 5),
  productController.createProduct,
);

router.put(
  "/:id",
  verifyToken,
  checkPermission("product:update"),
  upload.array("images", 5),
  productController.updateProduct,
);

router.delete(
  "/:id",
  verifyToken,
  checkPermission("product:delete"),
  productController.deleteProduct,
);

router.post(
  "/:id/variants",
  verifyToken,
  checkPermission("product:create"),
  productController.createVariant,
);

router.post(
  "/:id/variants/generate",
  verifyToken,
  checkPermission("product:create"),
  productController.generateVariants,
);

router.delete(
  "/variants/:variantId",
  verifyToken,
  checkPermission("product:delete"),
  productController.deleteVariant,
);

router.put(
  "/variants/:variantId",
  verifyToken,
  checkPermission("product:update"),
  upload.array("images", 5),
  productController.updateVariant,
);

// DELETE /:id aur DELETE /variants/:variantId — we are not using now

router.patch(
  "/:id/status",
  verifyToken,
  checkPermission("product:update"),
  productController.setProductStatus,
);

router.patch(
  "/variants/:variantId/status",
  verifyToken,
  checkPermission("product:update"),
  productController.setVariantStatus,
);

router.put(
  "/:id/colour-images",
  verifyToken,
  checkPermission("product:update"),
  upload.array("images", 5),
  productController.upsertColourImages,
);

export default router;
