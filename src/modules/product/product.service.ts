import prisma from "../../config/db.js";
import { Prisma } from "@prisma/client";
import { formatImageUrl, formatImageUrls } from "../../utils/formatImageUrl.js";
import {removeUploadedFiles } from "../../utils/compressImage.js";

interface CreateProductInput {
  name: string;
  slug?: string;
  description?: string;
  sku: string;
  price: number;
  mrp?: number;
  costPrice?: number;
  taxClassId?: string;
  categoryId?: string;
  stock?: number;
  lowStockThreshold?: number;
  images: string[];
  isReturnable?: boolean; // admin explicit set kare to override, warna undefined = category-default
  returnPolicyText?: string;
   variants?: CreateVariantInput[]; // manual variants
  generate?: GenerateVariantsInput; // auto-generate
}

interface UpdateProductInput {
  name?: string;
  slug?: string;
  description?: string;
  sku?: string;
  price?: number;
  mrp?: number;
  costPrice?: number;
  taxClassId?: string;
  categoryId?: string;
  stock?: number;
  lowStockThreshold?: number;
  images?: string[];
  isActive?: boolean;
  isReturnable?: boolean;
  returnPolicyText?: string;
}

interface ProductListQuery {
  page?: number;
  limit?: number;
  categoryId?: string;
  search?: string;
  includeInactive?: boolean;
}

interface AttributeInput {
  attributeId: string;
  value: string;
}

interface CreateVariantInput {
  name: string;
  sku: string;
  price: number;
  mrp?: number;
  stock?: number;
  attributes: AttributeInput[];
}

interface AttributeGroup {
  attributeId: string;
  values: string[];
}

interface GenerateVariantsInput {
  attributeGroups: AttributeGroup[];
  basePrice: number;
  baseMrp?: number;
  baseStock?: number;
}

interface UpdateVariantInput {
  name?: string;
  price?: number;
  mrp?: number;
  stock?: number;
  images?: string[];
  isActive?: boolean;
}

function generateSlug(input: string): string {
  return input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "");
}

function withFullImageUrls<T extends { images: string | null }>(product: T) {
  let imagesArray: string[] = [];
  if (product.images) {
    try {
      const parsed = JSON.parse(product.images);
      imagesArray = Array.isArray(parsed) ? parsed : [];
    } catch {
      imagesArray = []; // corrupted data — crash karne ki jagah empty images dikhao
    }
  }
  return { ...product, images: formatImageUrls(imagesArray) };
}

// ==================== STOCK HELPERS ====================
// Rule: variants hain (inactive bhi) → stock variants mein, warna Product.stock.
// resolveOrderItems / deductStock / cart bhi yahi rule follow karte hain.

function assertValidStock(n: number | undefined, label = "stock") {
  if (n === undefined) return;
  if (!Number.isInteger(n) || n < 0) {
    throw new Error(`${label} must be a non-negative integer`);
  }
}

// productId → active variants ke stock ka sum. Map mein key hona = product ke variants hain.
async function variantStockSummary(productIds: string[]) {
  const map = new Map<string, number>();
  if (productIds.length === 0) return map;

  const rows = await prisma.productVariant.groupBy({
    by: ["productId", "isActive"],
    where: { productId: { in: productIds } },
    _sum: { stock: true },
  });

  for (const r of rows) {
    map.set(
      r.productId,
      (map.get(r.productId) ?? 0) + (r.isActive ? (r._sum.stock ?? 0) : 0),
    );
  }
  return map;
}

function resolveStock(
  p: { id: string; stock: number },
  summary: Map<string, number>,
) {
  const hasVariants = summary.has(p.id);
  return { hasVariants, stock: hasVariants ? summary.get(p.id)! : p.stock };
}

// ==================== PRODUCT SERVICES ====================

// export async function createProductService(data: CreateProductInput) {
//   assertValidStock(data.stock);

//   const slug = generateSlug(data.slug || data.name);

//   const existingSku = await prisma.product.findUnique({
//     where: { sku: data.sku },
//   });
//   if (existingSku) {
//     throw new Error("A product with this SKU already exists");
//   }

//   const existingSlug = await prisma.product.findUnique({ where: { slug } });
//   if (existingSlug) {
//     throw new Error("A product with this slug already exists");
//   }

//   const product = await prisma.product.create({
//     data: {
//       name: data.name,
//       slug,
//       description: data.description,
//       sku: data.sku,
//       price: data.price,
//       mrp: data.mrp,
//       costPrice: data.costPrice,
//       taxClassId: data.taxClassId,
//       categoryId: data.categoryId,
//       stock: data.stock ?? 0,
//       lowStockThreshold: data.lowStockThreshold ?? 5,
//       images: JSON.stringify(data.images ?? []),
//       isReturnable: data.isReturnable,
//       returnPolicyText: data.returnPolicyText,
//     },
//   });

//   return withFullImageUrls(product);
// }


// ==================== TX-AWARE HELPERS ====================

type Db = Prisma.TransactionClient | typeof prisma;

async function resolveAttributeValueId(
  db: Db,
  attributeId: string,
  value: string,
) {
  const attribute = await db.attribute.findUnique({ where: { id: attributeId } });
  if (!attribute) throw new Error(`Attribute not found: ${attributeId}`);

  let av = await db.attributeValue.findFirst({
    where: { attributeId, value: { equals: value } },
  });
  if (!av) {
    av = await db.attributeValue.create({ data: { attributeId, value } });
  }
  return av.id;
}

async function createVariantCore(
  db: Db,
  product: { id: string; stock: number },
  data: CreateVariantInput,
) {
  assertValidStock(data.stock);

  if (product.stock > 0) {
    throw new Error(
      "Set product stock to 0 before adding variants — stock is tracked on variants",
    );
  }

  const existingSku = await db.productVariant.findUnique({
    where: { sku: data.sku },
  });
  if (existingSku) throw new Error(`A variant with SKU "${data.sku}" already exists`);

  const attributeValueIds: string[] = [];
  for (const attr of data.attributes) {
    attributeValueIds.push(
      await resolveAttributeValueId(db, attr.attributeId, attr.value),
    );
  }

  const variant = await db.productVariant.create({
    data: {
      productId: product.id,
      name: data.name,
      sku: data.sku,
      price: data.price,
      mrp: data.mrp,
      stock: data.stock ?? 0,
      images: JSON.stringify([]),
      attributeValues: {
        create: attributeValueIds.map((attributeValueId) => ({ attributeValueId })),
      },
    },
    include: {
      attributeValues: {
        include: { attributeValue: { include: { attribute: true } } },
      },
    },
  });

  return { ...variant, images: formatImageUrls([]) };
}

async function generateVariantsCore(
  db: Db,
  product: { id: string; sku: string; stock: number },
  data: GenerateVariantsInput,
) {
  assertValidStock(data.baseStock, "baseStock");

  if (product.stock > 0) {
    throw new Error(
      "Set product stock to 0 before adding variants — stock is tracked on variants",
    );
  }
  if (!data.attributeGroups || data.attributeGroups.length === 0) {
    throw new Error("At least one attribute group is required");
  }

  const resolvedGroups: { attributeId: string; label: string; valueId: string }[][] = [];

  for (const group of data.attributeGroups) {
    const items = [];
    for (const val of group.values) {
      const valueId = await resolveAttributeValueId(db, group.attributeId, val);
      items.push({ attributeId: group.attributeId, label: val, valueId });
    }
    resolvedGroups.push(items);
  }

  const created = [];
  for (const combo of cartesianProduct(resolvedGroups)) {
    const name = combo.map((c) => c.label).join(" - ");
    const skuSuffix = combo
      .map((c) => c.label.toUpperCase().replace(/\s+/g, ""))
      .join("-");
    const sku = `${product.sku}-${skuSuffix}`;

    const exists = await db.productVariant.findUnique({ where: { sku } });
    if (exists) continue;

    const variant = await db.productVariant.create({
      data: {
        productId: product.id,
        name,
        sku,
        price: data.basePrice,
        mrp: data.baseMrp,
        stock: data.baseStock ?? 0,
        images: JSON.stringify([]),
        attributeValues: {
          create: combo.map((c) => ({ attributeValueId: c.valueId })),
        },
      },
      include: {
        attributeValues: {
          include: { attributeValue: { include: { attribute: true } } },
        },
      },
    });
    created.push({ ...variant, images: formatImageUrls([]) });
  }
  return created;
}

// ==================== PRODUCT SERVICE ====================

interface CreateProductInput {
  name: string;
  slug?: string;
  description?: string;
  sku: string;
  price: number;
  mrp?: number;
  costPrice?: number;
  taxClassId?: string;
  categoryId?: string;
  stock?: number;
  lowStockThreshold?: number;
  images: string[];
  isReturnable?: boolean;
  returnPolicyText?: string;
  variants?: CreateVariantInput[];     // manual variants
  generate?: GenerateVariantsInput;    // ya auto-generate
}

export async function createProductService(data: CreateProductInput) {
  assertValidStock(data.stock);

  const hasVariants = (data.variants?.length ?? 0) > 0 || !!data.generate;

  // RULE: product create hone SE PEHLE reject — DB touch hi nahi hoga
  if (hasVariants && (data.stock ?? 0) > 0) {
    throw new Error(
      "This product has variants — set product stock to 0 and enter stock on the variants",
    );
  }

  const slug = generateSlug(data.slug || data.name);

  const [existingSku, existingSlug] = await Promise.all([
    prisma.product.findUnique({ where: { sku: data.sku } }),
    prisma.product.findUnique({ where: { slug } }),
  ]);
  if (existingSku) throw new Error("A product with this SKU already exists");
  if (existingSlug) throw new Error("A product with this slug already exists");

  const product = await prisma.$transaction(
    async (tx) => {
      const created = await tx.product.create({
        data: {
          name: data.name,
          slug,
          description: data.description,
          sku: data.sku,
          price: data.price,
          mrp: data.mrp,
          costPrice: data.costPrice,
          taxClassId: data.taxClassId,
          categoryId: data.categoryId,
          stock: data.stock ?? 0,
          lowStockThreshold: data.lowStockThreshold ?? 5,
          images: JSON.stringify(data.images ?? []),
          isReturnable: data.isReturnable,
          returnPolicyText: data.returnPolicyText,
        },
      });

      // koi bhi variant fail hua to poora tx rollback → product bhi nahi banega
      for (const v of data.variants ?? []) {
        await createVariantCore(tx, created, v);
      }
      if (data.generate) {
        await generateVariantsCore(tx, created, data.generate);
      }

      return created;
    },
    { timeout: 20_000 }, // default 5s hai; bahut saare variants pe kam padega
  );

  return withFullImageUrls(product);
}

// ==================== STANDALONE VARIANT SERVICES (wrappers) ====================

export async function createVariantService(
  productId: string,
  data: CreateVariantInput,
) {
  const product = await prisma.product.findUnique({ where: { id: productId } });
  if (!product) throw new Error("Product not found");
  return prisma.$transaction((tx) => createVariantCore(tx, product, data));
}

export async function generateVariantsService(
  productId: string,
  data: GenerateVariantsInput,
) {
  const product = await prisma.product.findUnique({ where: { id: productId } });
  if (!product) throw new Error("Product not found");
  return prisma.$transaction((tx) => generateVariantsCore(tx, product, data), {
    timeout: 20_000,
  });
}

export async function getAllProductsService(query: ProductListQuery) {
  const page = query.page && query.page > 0 ? query.page : 1;
  const limit = query.limit && query.limit > 0 ? query.limit : 20;
  const skip = (page - 1) * limit;

  const where: Prisma.ProductWhereInput = {};

  if (!query.includeInactive) {
    where.isActive = true;
  }

  if (query.categoryId) {
    where.categoryId = query.categoryId;
  }

  if (query.search) {
    where.name = { contains: query.search };
  }

  const [products, total] = await Promise.all([
    prisma.product.findMany({
      where,
      include: { category: true },
      skip,
      take: limit,
      orderBy: { createdAt: "desc" },
    }),
    prisma.product.count({ where }),
  ]);

   const summary = await variantStockSummary(products.map((p) => p.id));

  return {
    products: products.map((p) => {
      const { hasVariants, stock } = resolveStock(p, summary);
      return {
        ...withFullImageUrls(p),
        hasVariants,
        stock, // effective: variants ka active sum ya product ka apna
        isLowStock: stock <= p.lowStockThreshold,
        isReturnable: p.isReturnable ?? p.category?.isReturnable ?? true,
        returnPolicyText:
          p.returnPolicyText ?? p.category?.returnPolicyText ?? null,
      };
    }),
    pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
  };
}

export async function getProductByIdService(
  id: string,
  includeInactive = false,
) {
  const product = await prisma.product.findUnique({
    where: { id },
    include: {
      category: true,
      variants: {
        where: includeInactive ? undefined : { isActive: true },
        include: {
          attributeValues: {
            include: { attributeValue: { include: { attribute: true } } },
          },
        },
      },
      reviews: { include: { customer: { select: { id: true, name: true } } } },
    },
  });

  // inactive product public ko direct URL se bhi nahi dikhna chahiye
  if (!product || (!product.isActive && !includeInactive)) {
    throw new Error("Product not found");
  }

  const formatted = withFullImageUrls(product);

  // Resolution: product-level explicit setting > category default > true (fallback)
  const resolvedIsReturnable =
    product.isReturnable ?? product.category?.isReturnable ?? true;
  const resolvedReturnPolicyText =
    product.returnPolicyText ?? product.category?.returnPolicyText ?? null;

 const colourMap = await colourImageMap(id);
  const stockInfo = resolveStock(product, await variantStockSummary([id]));

  return {
    ...formatted,
    hasVariants: stockInfo.hasVariants,
    stock: stockInfo.stock,
    isReturnable: resolvedIsReturnable,
    returnPolicyText: resolvedReturnPolicyText, // raw product.isReturnable (jo null bhi ho sakta hai) ko yahan overwrite kar rahe hain resolved value se
    category: product.category
      ? {
          ...product.category,
          image: product.category.image
            ? formatImageUrl(product.category.image)
            : null,
        }
      : null,
  variants: product.variants.map((v) => resolveVariantImages(v, colourMap)),
    reviews: product.reviews.map((r) => {
      const date = new Date(r.createdAt);
      const day = String(date.getDate()).padStart(2, "0");
      const month = String(date.getMonth() + 1).padStart(2, "0");
      const year = date.getFullYear();

      return {
        ...r,
      images: formatImageUrls(safeParseImages(r.images, `review ${r.id}`)),
        createdAtFormatted: `${day}-${month}-${year}`,
      };
    }),
  };
}

export async function updateProductService(
  id: string,
  data: UpdateProductInput,
) {
  const existing = await prisma.product.findUnique({ where: { id } });
  if (!existing) {
    throw new Error("Product not found");
  }

    if (data.stock !== undefined) {
    assertValidStock(data.stock);
    const variantCount = await prisma.productVariant.count({
      where: { productId: id },
    });
    // variants hain to Product.stock sirf unchanged ya 0 (legacy reconcile) ho sakta hai.
    // Admin form unchanged value bhej deta hai, isliye usse reject nahi karte.
    if (variantCount > 0 && data.stock !== 0 && data.stock !== existing.stock) {
      throw new Error(
        "This product has variants — update stock on the variants, not the product",
      );
    }
  }

  if (data.sku && data.sku !== existing.sku) {
    const skuTaken = await prisma.product.findUnique({
      where: { sku: data.sku },
    });
    if (skuTaken) {
      throw new Error("A product with this SKU already exists");
    }
  }

  let slug = existing.slug;
  if (data.slug) {
    slug = generateSlug(data.slug);
    const slugTaken = await prisma.product.findFirst({
      where: { slug, NOT: { id } },
    });
    if (slugTaken) {
      throw new Error("A product with this slug already exists");
    }
  }

  // images ko alag nikaal lo, baaki sab spread kar do
  const { images, ...rest } = data;

  const updateData: Prisma.ProductUncheckedUpdateInput = {
    ...rest,
    slug,
    ...(images ? { images: JSON.stringify(images) } : {}),
  };

  const updated = await prisma.product.update({
    where: { id },
    data: updateData,
  });
  if (images) {
  await removeUploadedFiles(safeParseImages(existing.images, `product ${id}`));
}
  return withFullImageUrls(updated);
}

export async function deleteProductService(id: string) {
  const existing = await prisma.product.findUnique({ where: { id } });
  if (!existing) {
    throw new Error("Product not found");
  }

  return prisma.product.update({ where: { id }, data: { isActive: false } });
}

// ==================== VARIANT SERVICES ====================

// export async function createVariantService(
//   productId: string,
//   data: CreateVariantInput,
// ) {
//   assertValidStock(data.stock);

//   const product = await prisma.product.findUnique({ where: { id: productId } });
//   if (!product) {
//     throw new Error("Product not found");
//   }
//   if (product.stock > 0) {
//     throw new Error(
//       "Set product stock to 0 before adding variants — stock is tracked on variants",
//     );
//   }

//   const existingSku = await prisma.productVariant.findUnique({
//     where: { sku: data.sku },
//   });
//   if (existingSku) {
//     throw new Error("A variant with this SKU already exists");
//   }

//   const attributeValueIds: string[] = [];

//   for (const attr of data.attributes) {
//     const attribute = await prisma.attribute.findUnique({
//       where: { id: attr.attributeId },
//     });
//     if (!attribute) {
//       throw new Error(`Attribute not found: ${attr.attributeId}`);
//     }

//     let attributeValue = await prisma.attributeValue.findFirst({
//       where: { attributeId: attr.attributeId, value: { equals: attr.value } },
//     });

//     if (!attributeValue) {
//       attributeValue = await prisma.attributeValue.create({
//         data: { attributeId: attr.attributeId, value: attr.value },
//       });
//     }

//     attributeValueIds.push(attributeValue.id);
//   }

//   const variant = await prisma.productVariant.create({
//     data: {
//       productId,
//       name: data.name,
//       sku: data.sku,
//       price: data.price,
//       mrp: data.mrp,
//       stock: data.stock ?? 0,
//       images: JSON.stringify([]),
//       attributeValues: {
//         create: attributeValueIds.map((attributeValueId) => ({
//           attributeValueId,
//         })),
//       },
//     },
//     include: {
//       attributeValues: {
//         include: { attributeValue: { include: { attribute: true } } },
//       },
//     },
//   });

//   return {
//     ...variant,
//     images: formatImageUrls(JSON.parse(variant.images || "[]")),
//   };
// }

export async function getVariantsByProductService(
  productId: string,
  includeInactive = false,
) {
  const product = await prisma.product.findUnique({ where: { id: productId } });
  if (!product || (!product.isActive && !includeInactive)) {
    throw new Error("Product not found");
  }

  const variants = await prisma.productVariant.findMany({
    where: { productId, ...(includeInactive ? {} : { isActive: true }) },
    include: {
      attributeValues: {
        include: { attributeValue: { include: { attribute: true } } },
      },
    },
  });

const colourMap = await colourImageMap(productId);
return variants.map((v) => resolveVariantImages(v, colourMap));
}

export async function deleteVariantService(variantId: string) {
  const existing = await prisma.productVariant.findUnique({
    where: { id: variantId },
  });
  if (!existing) {
    throw new Error("Variant not found");
  }

  return prisma.productVariant.update({
    where: { id: variantId },
    data: { isActive: false },
  });
}

export async function updateVariantService(
  variantId: string,
  data: UpdateVariantInput,
) {
  assertValidStock(data.stock);

  const existing = await prisma.productVariant.findUnique({
    where: { id: variantId },
  });
  if (!existing) {
    throw new Error("Variant not found");
  }

  const variant = await prisma.productVariant.update({
    where: { id: variantId },
    data: {
      name: data.name,
      price: data.price,
      mrp: data.mrp,
      stock: data.stock,
      images: data.images ? JSON.stringify(data.images) : undefined,
      isActive: data.isActive,
    },
    include: {
      attributeValues: {
        include: { attributeValue: { include: { attribute: true } } },
      },
    },
  });
  if (data.images) {
    await removeUploadedFiles(
      safeParseImages(existing.images, `variant ${variantId}`),
    );
  }

  return {
    ...variant,
    images: formatImageUrls(
      safeParseImages(variant.images, `variant ${variantId}`),
    ),
  };
}

// Cartesian product helper — [[A,B],[X,Y]] → [[A,X],[A,Y],[B,X],[B,Y]]
function cartesianProduct<T>(arrays: T[][]): T[][] {
  return arrays.reduce<T[][]>(
    (acc, curr) => acc.flatMap((combo) => curr.map((item) => [...combo, item])),
    [[]],
  );
}

// export async function generateVariantsService(
//   productId: string,
//   data: GenerateVariantsInput,
// ) {
//   assertValidStock(data.baseStock, "baseStock");

//   const product = await prisma.product.findUnique({ where: { id: productId } });
//   if (!product) {
//     throw new Error("Product not found");
//   }
//   if (product.stock > 0) {
//     throw new Error(
//       "Set product stock to 0 before adding variants — stock is tracked on variants",
//     );
//   }

//   if (!data.attributeGroups || data.attributeGroups.length === 0) {
//     throw new Error("At least one attribute group is required");
//   }

//   const resolvedGroups: {
//     attributeId: string;
//     label: string;
//     valueId: string;
//   }[][] = [];

//   for (const group of data.attributeGroups) {
//     const attribute = await prisma.attribute.findUnique({
//       where: { id: group.attributeId },
//     });
//     if (!attribute) {
//       throw new Error(`Attribute not found: ${group.attributeId}`);
//     }

//     const groupItems = [];
//     for (const val of group.values) {
//       let attributeValue = await prisma.attributeValue.findFirst({
//         where: { attributeId: group.attributeId, value: { equals: val } },
//       });

//       if (!attributeValue) {
//         attributeValue = await prisma.attributeValue.create({
//           data: { attributeId: group.attributeId, value: val },
//         });
//       }

//       groupItems.push({
//         attributeId: group.attributeId,
//         label: val,
//         valueId: attributeValue.id,
//       });
//     }

//     resolvedGroups.push(groupItems);
//   }

//   const combinations = cartesianProduct(resolvedGroups);

//   const createdVariants = [];

//   for (const combo of combinations) {
//     const variantName = combo.map((c) => c.label).join(" - ");
//     const skuSuffix = combo
//       .map((c) => c.label.toUpperCase().replace(/\s+/g, ""))
//       .join("-");
//     const sku = `${product.sku}-${skuSuffix}`;

//     const existingSku = await prisma.productVariant.findUnique({
//       where: { sku },
//     });
//     if (existingSku) {
//       continue;
//     }

//     const variant = await prisma.productVariant.create({
//       data: {
//         productId,
//         name: variantName,
//         sku,
//         price: data.basePrice,
//         mrp: data.baseMrp,
//         stock: data.baseStock ?? 0,
//         images: JSON.stringify([]),
//         attributeValues: {
//           create: combo.map((c) => ({ attributeValueId: c.valueId })),
//         },
//       },
//       include: {
//         attributeValues: {
//           include: { attributeValue: { include: { attribute: true } } },
//         },
//       },
//     });

//     createdVariants.push({
//       ...variant,
//       images: formatImageUrls(JSON.parse(variant.images || "[]")),
//     });
//   }

//   return createdVariants;
// }

// ==================== POS BILLING SEARCH ====================
// Cashier/Admin dono POS Panel pe isse use karenge billing counter pe.
// costPrice yahan kabhi select nahi hota — Cashier ko margin/cost dikhna nahi chahiye.

interface PosProductSearchQuery {
  search?: string; // name YA sku dono pe match karega
  page?: number;
  limit?: number;
}

function safeParseImages(raw: string | null, ctx: string): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    console.error(`[POS] corrupted images -> ${ctx}, len=${raw.length}`);
    return [];
  }
}

export async function getProductsForPosService(query: PosProductSearchQuery) {
  const page = query.page && query.page > 0 ? query.page : 1;
  const limit = query.limit && query.limit > 0 ? query.limit : 20;

  const where: Prisma.ProductWhereInput = { isActive: true };

  if (query.search) {
    where.OR = [
      { name: { contains: query.search } },
      { sku: { contains: query.search } },
    ];
  }

  const products = await prisma.product.findMany({
    where,
    select: {
      id: true,
      name: true,
      sku: true,
      price: true,
      stock: true,
      images: true,
      _count: { select: { variants: true } },
      variants: {
        where: { isActive: true }, // inactive variants billing mein na aayein
        select: {
          id: true,
          name: true,
          sku: true,
          price: true,
          stock: true,
          images: true,
          attributeValues: {
            select: {
              attributeValueId: true,
              attributeValue: {
                select: { value: true, attribute: { select: { name: true } } },
              },
            },
          },
        },
      },
    },
    orderBy: { name: "asc" },
  });

    // saare products ki colour images ek hi query me (N+1 nahi)
  const colourRows = await prisma.productColorImage.findMany({
    where: { productId: { in: products.map((p) => p.id) } },
  });
  const colourByProduct = new Map<string, Map<string, string[]>>();
  for (const r of colourRows) {
    if (!colourByProduct.has(r.productId)) {
      colourByProduct.set(r.productId, new Map());
    }
    colourByProduct
      .get(r.productId)!
      .set(r.attributeValueId, safeParseImages(r.images, `colour ${r.id}`));
  }

  const withStockInfo = products.map((p) => {
    // _count inactive bhi gintа hai — resolveOrderItems ka same rule, isse POS aur order create ek jaisa behave karenge
    const hasVariants = p._count.variants > 0;
    const activeStock = p.variants.reduce((s, v) => s + v.stock, 0);
    const inStock = hasVariants
      ? p.variants.some((v) => v.stock > 0)
      : p.stock > 0;

    const imgs = safeParseImages(p.images, `product ${p.id}`);

    return {
      id: p.id,
      name: p.name,
      sku: p.sku,
      price: Number(p.price),
      stock: hasVariants ? activeStock : p.stock,
      image: imgs.length > 0 ? formatImageUrl(imgs[0]) : null,
      hasVariants,
      inStock,
      // variants: ... same as before
      variants: p.variants.map((v) => {
        const vImgs = safeParseImages(v.images, `variant ${v.id}`);
        const colourId = v.attributeValues.find((x) =>
          isColourAttribute(x.attributeValue.attribute.name),
        )?.attributeValueId;
        const cImgs = colourId
          ? (colourByProduct.get(p.id)?.get(colourId) ?? [])
          : [];
        const imgs = vImgs.length > 0 ? vImgs : cImgs; // resolveVariantImages jaisi hi priority

        return {
          id: v.id,
          name: v.name,
          sku: v.sku,
          price: Number(v.price),
          stock: v.stock,
          inStock: v.stock > 0,
          image: imgs.length > 0 ? formatImageUrl(imgs[0]) : null,
        };
      }),
    };
  });

  const inStockOnly = withStockInfo.filter((p) => p.inStock);

  const total = inStockOnly.length;
  const start = (page - 1) * limit;
  const paginated = inStockOnly.slice(start, start + limit);

  return {
    products: paginated,
    pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
  };
}
export async function setProductStatusService(id: string, isActive: boolean) {
  const existing = await prisma.product.findUnique({ where: { id } });
  if (!existing) throw new Error("Product not found");

  // variants ko touch nahi karte — reactivate par purani states wapas milengi
  return prisma.product.update({
    where: { id },
    data: { isActive },
    select: { id: true, name: true, isActive: true },
  });
}

export async function setVariantStatusService(
  variantId: string,
  isActive: boolean,
) {
  const existing = await prisma.productVariant.findUnique({
    where: { id: variantId },
  });
  if (!existing) throw new Error("Variant not found");

  const variant = await prisma.productVariant.update({
    where: { id: variantId },
    data: { isActive },
    select: { id: true, name: true, isActive: true, productId: true },
  });

  let warning: string | undefined;
  if (!isActive) {
    const activeCount = await prisma.productVariant.count({
      where: { productId: existing.productId, isActive: true },
    });
    if (activeCount === 0) {
      warning =
        "This was the last active variant — the product has no purchasable variants now";
    }
  }

  return { variant, warning };
}

// getProductByIdService we start from here

const isColourAttribute = (name: string) =>
  ["color", "colour"].includes(name.trim().toLowerCase());

async function colourImageMap(productId: string) {
  const rows = await prisma.productColorImage.findMany({ where: { productId } });
  return new Map(
    rows.map((r) => [r.attributeValueId, safeParseImages(r.images, `colour ${r.id}`)]),
  );
}

function resolveVariantImages<
  V extends {
    id: string;
    images: string | null;
    attributeValues: {
      attributeValueId: string;
      attributeValue: { value: string; attribute: { name: string } };
    }[];
  },
>(v: V, colourMap: Map<string, string[]>) {
  const own = safeParseImages(v.images, `variant ${v.id}`);
  const colourAv = v.attributeValues.find((x) =>
    isColourAttribute(x.attributeValue.attribute.name),
  );
  const colourId = colourAv?.attributeValueId ?? null;
  const imgs = own.length ? own : colourId ? (colourMap.get(colourId) ?? []) : [];

  return {
    ...v,
    colorValueId: colourId,
    colorName: colourAv?.attributeValue.value ?? null,
    images: formatImageUrls(imgs), // khaali ho to frontend product images dikhaye
  };
}

export async function upsertColourImagesService(
  productId: string,
  attributeValueId: string,
  images: string[],
) {
  const product = await prisma.product.findUnique({ where: { id: productId } });
  if (!product) throw new Error("Product not found");

  const used = await prisma.variantAttributeValue.findFirst({
    where: { attributeValueId, variant: { productId } },
  });
  if (!used) throw new Error("This colour is not used in any variant of this product");

  const where = { productId_attributeValueId: { productId, attributeValueId } };
  const existing = await prisma.productColorImage.findUnique({ where });

  await prisma.productColorImage.upsert({
    where,
    create: { productId, attributeValueId, images: JSON.stringify(images) },
    update: { images: JSON.stringify(images) },
  });

  // replace: purani files disk se hata do, yahi server weight bachata hai
  if (existing) {
    await removeUploadedFiles(safeParseImages(existing.images, `colour ${existing.id}`));
  }

  return { productId, attributeValueId, images: formatImageUrls(images) };
}



