import fs from "fs/promises";
import { Request, Response } from "express";
import * as productService from "./product.service.js";
import { compressToWebp, removeUploadedFiles } from "../../utils/compressImage.js";

export async function upsertColourImages(req: Request, res: Response) {
  const files = (req.files as Express.Multer.File[]) || [];
  let images: string[] = [];
  try {
    const productId = req.params.id as string;
    const { attributeValueId } = req.body;

    if (!attributeValueId || files.length === 0) {
      await Promise.all(files.map((f) => fs.unlink(f.path).catch(() => {})));
      return res
        .status(400)
        .json({ message: "attributeValueId and at least one image are required" });
    }

    images = await Promise.all(files.map(compressToWebp));
    const data = await productService.upsertColourImagesService(
      productId,
      attributeValueId,
      images,
    );
    return res.status(200).json({ message: "Colour images saved", data });
  } catch (error: any) {
    await removeUploadedFiles(images);
    return res.status(400).json({ message: error.message });
  }
}

// ==================== PRODUCT CONTROLLERS ====================
//helper for create product
function validateProductBody(b: any): string | null {
  const has = (v: any) => v !== undefined && v !== "";

  if (!String(b.name ?? "").trim() || !String(b.sku ?? "").trim())
    return "name and sku are required";
  if (!has(b.price) || !Number.isFinite(Number(b.price)) || Number(b.price) <= 0)
    return "price must be a positive number";
  if (has(b.mrp) && (!Number.isFinite(Number(b.mrp)) || Number(b.mrp) <= 0))
    return "mrp must be a positive number";
  if (has(b.costPrice) && (!Number.isFinite(Number(b.costPrice)) || Number(b.costPrice) < 0))
    return "costPrice must be a non-negative number";
  for (const k of ["stock", "lowStockThreshold"]) {
    if (has(b[k]) && (!Number.isInteger(Number(b[k])) || Number(b[k]) < 0))
      return `${k} must be a non-negative integer`;
  }
  return null;
}

// export async function createProduct(req: Request, res: Response) {
//   const files = (req.files as Express.Multer.File[]) || [];
//   let images: string[] = [];
//   try {
//     const {
//       name, slug, description, sku, price, mrp, costPrice, taxClassId,
//       categoryId, stock, lowStockThreshold, isReturnable, returnPolicyText,
//     } = req.body;

//     const validationError = validateProductBody(req.body);
//     if (validationError) {
//       await Promise.all(files.map((f) => fs.unlink(f.path).catch(() => {})));
//       return res.status(400).json({ message: validationError });
//     }

//     images = await Promise.all(files.map(compressToWebp));

//     const product = await productService.createProductService({
//       name,
//       slug,
//       description,
//       sku,
//       price: Number(price),
//       mrp: mrp ? Number(mrp) : undefined,
//       costPrice: costPrice ? Number(costPrice) : undefined,
//       taxClassId,
//       categoryId,
//       stock: stock ? Number(stock) : undefined,
//       lowStockThreshold: lowStockThreshold ? Number(lowStockThreshold) : undefined,
//       images,
//       isReturnable:
//         isReturnable !== undefined
//           ? isReturnable === "true" || isReturnable === true
//           : undefined,
//       returnPolicyText,
//     });

//     return res.status(201).json({ message: "Product created", data: product });
//   } catch (error: any) {
//     await removeUploadedFiles(images);
//     return res.status(400).json({ message: error.message });
//   }
// }

export async function createProduct(req: Request, res: Response) {
  const files = (req.files as Express.Multer.File[]) || [];
  let images: string[] = [];
  const cleanupRaw = () =>
    Promise.all(files.map((f) => fs.unlink(f.path).catch(() => {})));

  try {
    const {
      name, slug, description, sku, price, mrp, costPrice, taxClassId,
      categoryId, stock, lowStockThreshold, isReturnable, returnPolicyText,
    } = req.body;

    const validationError = validateProductBody(req.body);
    if (validationError) {
      await cleanupRaw();
      return res.status(400).json({ message: validationError });
    }

    // multipart mein variants JSON string ban ke aate hain
    let variants, generate;
    try {
      variants = req.body.variants ? JSON.parse(req.body.variants) : undefined;
      generate = req.body.generate ? JSON.parse(req.body.generate) : undefined;
    } catch {
      await cleanupRaw();
      return res.status(400).json({ message: "variants/generate must be valid JSON" });
    }

    // variants ke saath stock rule yahin pe jaldi fail kar do (image compress se pehle)
    const hasVariants = (variants?.length ?? 0) > 0 || !!generate;
    if (hasVariants && Number(stock) > 0) {
      await cleanupRaw();
      return res.status(400).json({
        message: "This product has variants — set product stock to 0 and enter stock on the variants",
      });
    }

    images = await Promise.all(files.map(compressToWebp));

    const product = await productService.createProductService({
      name, slug, description, sku,
      price: Number(price),
      mrp: mrp ? Number(mrp) : undefined,
      costPrice: costPrice ? Number(costPrice) : undefined,
      taxClassId, categoryId,
      stock: stock ? Number(stock) : undefined,
      lowStockThreshold: lowStockThreshold ? Number(lowStockThreshold) : undefined,
      images,
      isReturnable:
        isReturnable !== undefined
          ? isReturnable === "true" || isReturnable === true
          : undefined,
      returnPolicyText,
      variants: variants?.map((v: any) => ({
        ...v,
        price: Number(v.price),
        mrp: v.mrp ? Number(v.mrp) : undefined,
        stock: v.stock ? Number(v.stock) : undefined,
      })),
      generate: generate && {
        ...generate,
        basePrice: Number(generate.basePrice),
        baseMrp: generate.baseMrp ? Number(generate.baseMrp) : undefined,
        baseStock: generate.baseStock ? Number(generate.baseStock) : undefined,
      },
    });

    return res.status(201).json({ message: "Product created", data: product });
  } catch (error: any) {
    await removeUploadedFiles(images);
    return res.status(400).json({ message: error.message });
  }
}

export async function getAllProducts(req: Request, res: Response) {
  try {
    const { page, limit, categoryId, search} = req.query;

    // const canSeeInactive =
    //   includeInactive === "true" &&
    //   req.user &&
    //   (req.user.role === "ADMIN" || req.user.role === "MANAGER");

    const result = await productService.getAllProductsService({
      page: page ? Number(page) : undefined,
      limit: limit ? Number(limit) : undefined,
      categoryId: categoryId as string | undefined,
      search: search as string | undefined,
      includeInactive: canSeeInactive(req),
    });

    return res
      .status(200)
      .json({ data: result.products, pagination: result.pagination });
  } catch (error: any) {
    return res.status(500).json({ message: error.message });
  }
}

export async function getProductById(req: Request, res: Response) {
  try {
    const id = req.params.id as string;
    const product = await productService.getProductByIdService(
      id,
      canSeeInactive(req),
    );
    return res.status(200).json({ data: product });
  } catch (error: any) {
    return res.status(404).json({ message: error.message });
  }
}

export async function updateProduct(req: Request, res: Response) {
  const files = (req.files as Express.Multer.File[]) || [];
  let images: string[] | undefined;
  try {
    const id = req.params.id as string;
    const {
      name, slug, description, sku, price, mrp, costPrice, taxClassId,
      categoryId, stock, lowStockThreshold, isActive, isReturnable, returnPolicyText,
    } = req.body;

    images =
      files.length > 0 ? await Promise.all(files.map(compressToWebp)) : undefined;

    const product = await productService.updateProductService(id, {
      name,
      slug,
      description,
      sku,
      price: price ? Number(price) : undefined,
      mrp: mrp ? Number(mrp) : undefined,
      costPrice: costPrice ? Number(costPrice) : undefined,
      taxClassId,
      categoryId,
      stock: stock ? Number(stock) : undefined,
      lowStockThreshold: lowStockThreshold ? Number(lowStockThreshold) : undefined,
      images,
      isActive:
        isActive !== undefined ? isActive === "true" || isActive === true : undefined,
      isReturnable:
        isReturnable !== undefined
          ? isReturnable === "true" || isReturnable === true
          : undefined,
      returnPolicyText,
    });

    return res.status(200).json({ message: "Product updated", data: product });
  } catch (error: any) {
    if (images) await removeUploadedFiles(images);
    return res.status(400).json({ message: error.message });
  }
}

export async function deleteProduct(req: Request, res: Response) {
  try {
    const id = req.params.id as string;
    await productService.deleteProductService(id);
    return res.status(200).json({ message: "Product deactivated" });
  } catch (error: any) {
    return res.status(400).json({ message: error.message });
  }
}

// ==================== VARIANT CONTROLLERS ====================

export async function createVariant(req: Request, res: Response) {
  try {
    const productId = req.params.id as string;
    const { name, sku, price, mrp, stock, attributes } = req.body;

    if (!name || !sku || !price || !attributes) {
      return res
        .status(400)
        .json({ message: "name, sku, price, and attributes are required" });
    }

    const variant = await productService.createVariantService(productId, {
      name,
      sku,
      price: Number(price),
      mrp: mrp ? Number(mrp) : undefined,
      stock: stock ? Number(stock) : undefined,
      attributes,
    });

    return res.status(201).json({ message: "Variant created", data: variant });
  } catch (error: any) {
    return res.status(400).json({ message: error.message });
  }
}

export async function getVariantsByProduct(req: Request, res: Response) {
  try {
    const productId = req.params.id as string;
    const variants = await productService.getVariantsByProductService(
      productId,
      canSeeInactive(req),
    );
    return res.status(200).json({ data: variants });
  } catch (error: any) {
    return res.status(404).json({ message: error.message });
  }
}

export async function deleteVariant(req: Request, res: Response) {
  try {
    const variantId = req.params.variantId as string;
    await productService.deleteVariantService(variantId);
    return res.status(200).json({ message: "Variant deleted" });
  } catch (error: any) {
    return res.status(400).json({ message: error.message });
  }
}

export async function generateVariants(req: Request, res: Response) {
  try {
    const productId = req.params.id as string;
    const { attributeGroups, basePrice, baseMrp, baseStock } = req.body;

    if (!attributeGroups || !basePrice) {
      return res
        .status(400)
        .json({ message: "attributeGroups and basePrice are required" });
    }

    const variants = await productService.generateVariantsService(productId, {
      attributeGroups,
      basePrice: Number(basePrice),
      baseMrp: baseMrp ? Number(baseMrp) : undefined,
      baseStock: baseStock ? Number(baseStock) : undefined,
    });

    return res.status(201).json({
      message: `${variants.length} variants generated`,
      data: variants,
    });
  } catch (error: any) {
    return res.status(400).json({ message: error.message });
  }
}

export async function updateVariant(req: Request, res: Response) {
  const files = (req.files as Express.Multer.File[]) || [];
  let images: string[] | undefined;
  try {
    const variantId = req.params.variantId as string;
    const { name, price, mrp, stock } = req.body;

    images =
      files.length > 0 ? await Promise.all(files.map(compressToWebp)) : undefined;

    const variant = await productService.updateVariantService(variantId, {
      name,
      price: price ? Number(price) : undefined,
      mrp: mrp ? Number(mrp) : undefined,
      stock: stock ? Number(stock) : undefined,
      images,
    });

    return res.status(200).json({ message: "Variant updated", data: variant });
  } catch (error: any) {
    if (images) await removeUploadedFiles(images);
    return res.status(400).json({ message: error.message });
  }
}

export async function getProductsForPos(req: Request, res: Response) {
  try {
    const { search, page, limit } = req.query;

    const result = await productService.getProductsForPosService({
      search: search as string | undefined,
      page: page ? Number(page) : undefined,
      limit: limit ? Number(limit) : undefined,
    });

    return res
      .status(200)
      .json({ data: result.products, pagination: result.pagination });
  } catch (error: any) {
    return res.status(error.statusCode || 400).json({ message: error.message });
  }
}

//helper

function parseBool(v: unknown): boolean | undefined {
  if (typeof v === "boolean") return v;
  if (v === "true") return true;
  if (v === "false") return false;
  return undefined;
}

//helper

function canSeeInactive(req: Request): boolean {
  return (
    req.query.includeInactive === "true" &&
    !!req.user &&
    (req.user.role === "ADMIN" || req.user.role === "MANAGER")
  );
}

export async function setProductStatus(req: Request, res: Response) {
  try {
    const id = req.params.id as string;
    const isActive = parseBool(req.body.isActive);
    if (isActive === undefined) {
      return res
        .status(400)
        .json({ message: "isActive (boolean) is required" });
    }
    const product = await productService.setProductStatusService(id, isActive);
    return res.status(200).json({
      message: isActive ? "Product activated" : "Product deactivated",
      data: product,
    });
  } catch (error: any) {
    return res.status(400).json({ message: error.message });
  }
}

export async function setVariantStatus(req: Request, res: Response) {
  try {
    const variantId = req.params.variantId as string;
    const isActive = parseBool(req.body.isActive);
    if (isActive === undefined) {
      return res
        .status(400)
        .json({ message: "isActive (boolean) is required" });
    }
    const { variant, warning } = await productService.setVariantStatusService(
      variantId,
      isActive,
    );
    return res.status(200).json({
      message: isActive ? "Variant activated" : "Variant deactivated",
      data: variant,
      ...(warning ? { warning } : {}),
    });
  } catch (error: any) {
    return res.status(400).json({ message: error.message });
  }
}
