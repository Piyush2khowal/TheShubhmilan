import {
  digitalGroups,
  digitalInvitations,
  physicalCards,
  stationery,
  stationerySubcategories,
  videoInvitations,
  type BaseProduct,
} from "@/data/products";
import { connectToDatabase } from "./mongodb.server";
import {
  CategoryModel,
  ProductModel,
  getOrCreateCatalogueMeta,
} from "./catalogue-model.server";
import { slugify } from "./product.shared";

export async function seedCatalogueData(options: { force?: boolean } = {}) {
  await connectToDatabase();

  const meta = await getOrCreateCatalogueMeta();
  const deletedProductKeys = new Set(
    (meta.deletedProductKeys || []).map((k) => k.trim().toLowerCase()),
  );
  const deletedCategoryKeys = new Set(
    (meta.deletedCategoryKeys || []).map((k) => k.trim().toLowerCase()),
  );

  const totalCategories = await CategoryModel.countDocuments({ isDeleted: { $ne: true } });
  const totalProducts = await ProductModel.countDocuments({ isDeleted: { $ne: true } });

  // If the catalogue has already been initialized previously and has active data,
  // skip re-seeding unless force=true; even when force=true, deleted tombstones
  // and existing items are strictly respected so nothing is ever duplicated or restored.
  if (meta.initialized && !options.force) {
    return {
      message:
        "Catalogue is already synced with MongoDB. Deleted designs stay removed and existing data is preserved.",
      categoriesCount: totalCategories,
      productsCount: totalProducts,
      importedCount: 0,
    };
  }

  function isCategoryDeleted(name: string, slug: string): boolean {
    return (
      deletedCategoryKeys.has(slug.toLowerCase()) ||
      deletedCategoryKeys.has(name.trim().toLowerCase())
    );
  }

  function isProductDeleted(p: BaseProduct, slug: string): boolean {
    const titleLower = (p.title || "").trim().toLowerCase();
    return (
      deletedProductKeys.has((p.id || "").trim().toLowerCase()) ||
      deletedProductKeys.has(slug.toLowerCase()) ||
      (titleLower ? deletedProductKeys.has(titleLower) : false)
    );
  }

  // 1. Root categories
  const rootDefinitions = [
    {
      name: "Digital Invitations",
      slug: "digital-invite",
      description: "Wedding invitation PDFs, path & pooja, kids celebrations and digital stationery.",
      displayOrder: 1,
    },
    {
      name: "Stationery",
      slug: "stationery",
      description: "Signages, welcome notes, menus, itineraries, money envelopes, tags and scrolls.",
      displayOrder: 2,
    },
    {
      name: "Physical Cards",
      slug: "physical-cards",
      description: "Printed invitation cards — boxes, laser-cut covers, foil press and scrolls.",
      displayOrder: 3,
    },
    {
      name: "Video Invitations",
      slug: "video-invitations",
      description: "Animated invitation films for save the date, wedding and ring ceremonies.",
      displayOrder: 4,
    },
  ];

  const rootCategoryMap = new Map<string, any>();

  for (const def of rootDefinitions) {
    // Check including soft-deleted records so deleted categories never respawn
    let cat = await CategoryModel.findOne({
      $or: [{ sourceKey: def.slug }, { slug: def.slug }, { name: def.name }],
    });
    if (!cat && !isCategoryDeleted(def.name, def.slug)) {
      cat = await CategoryModel.create({
        name: def.name,
        slug: def.slug,
        sourceKey: def.slug,
        type: "category",
        parentId: null,
        description: def.description,
        active: true,
        displayOrder: def.displayOrder,
        isDeleted: false,
      });
    } else if (cat && !cat.sourceKey) {
      cat.sourceKey = def.slug;
      await cat.save();
    }
    if (cat && !cat.isDeleted) {
      rootCategoryMap.set(def.slug, cat);
    }
  }

  const digitalRoot = rootCategoryMap.get("digital-invite");
  const stationeryRoot = rootCategoryMap.get("stationery");
  const physicalRoot = rootCategoryMap.get("physical-cards");
  const videoRoot = rootCategoryMap.get("video-invitations");

  // 2. Subcategories
  const subcategoryMap = new Map<string, any>();

  async function ensureSubcategory(
    subName: string,
    parentCat: any,
    description: string,
    order: number,
  ) {
    if (!parentCat) return;
    const slug = slugify(subName);
    let sub = await CategoryModel.findOne({
      $or: [{ sourceKey: slug }, { slug }],
    });

    if (!sub && !isCategoryDeleted(subName, slug)) {
      sub = await CategoryModel.create({
        name: subName,
        slug,
        sourceKey: slug,
        type: "subcategory",
        parentId: parentCat._id,
        description,
        active: true,
        displayOrder: order,
        isDeleted: false,
      });
    } else if (sub && !sub.sourceKey) {
      sub.sourceKey = slug;
      await sub.save();
    }

    if (sub && !sub.isDeleted) {
      subcategoryMap.set(subName.toLowerCase(), sub);
    }
  }

  let digitalOrder = 1;
  for (const group of digitalGroups) {
    if (group.group === "Video Invite") continue;
    for (const subName of group.subcategories) {
      await ensureSubcategory(
        subName,
        digitalRoot,
        `${subName} designs — elegant typography and bespoke layouts.`,
        digitalOrder++,
      );
    }
  }

  let statOrder = 1;
  for (const subName of stationerySubcategories) {
    await ensureSubcategory(
      subName,
      stationeryRoot,
      `${subName} — printed on luxury cardstock with foil accents.`,
      statOrder++,
    );
  }

  const physicalSubs = ["Boxed Invitations", "Laser Cut Jaali", "Scroll Invitations", "Foil Pressed Cards"];
  let physOrder = 1;
  for (const subName of physicalSubs) {
    await ensureSubcategory(
      subName,
      physicalRoot,
      `Handcrafted heirloom ${subName.toLowerCase()}.`,
      physOrder++,
    );
  }

  const videoSubs = ["Save the Date Films", "Wedding Films", "Ring Ceremony Films"];
  let vidOrder = 1;
  for (const subName of videoSubs) {
    await ensureSubcategory(
      subName,
      videoRoot,
      `Bespoke animated ${subName.toLowerCase()}.`,
      vidOrder++,
    );
  }

  // 3. Products
  let importedCount = 0;

  async function importProduct(p: BaseProduct, defaultParentCat: any, type: string, order: number) {
    if (!defaultParentCat) return;
    const slug = slugify(p.title || p.id);

    // Never recreate a product that the admin has deleted
    if (isProductDeleted(p, slug)) {
      return;
    }

    // Check across BOTH active and soft-deleted documents, and by sourceKey/slug/title/name
    const existing = await ProductModel.findOne({
      $or: [
        { sourceKey: p.id },
        { slug },
        { title: p.title },
        { name: p.title },
      ],
    });

    if (existing) {
      // Backfill sourceKey safely if missing without altering user edits
      if (!existing.sourceKey) {
        existing.sourceKey = p.id;
        await existing.save();
      }
      return;
    }

    const subcategoryObj = p.subcategory ? subcategoryMap.get(p.subcategory.toLowerCase()) : null;
    const categoryId = subcategoryObj ? subcategoryObj._id : defaultParentCat._id;
    const parentId = defaultParentCat._id;

    const gallery = Array.from(
      new Set([p.image, ...(Array.isArray(p.images) ? p.images : [])].filter(Boolean)),
    ).slice(0, 5);

    await ProductModel.create({
      name: p.title,
      title: p.title,
      slug,
      sourceKey: p.id,
      type,
      categoryId,
      parentId,
      category: p.subcategory || defaultParentCat.name,
      collection: p.collection || "",
      collectionName: p.collection || "",
      price: p.priceValue || (typeof p.price === "number" ? p.price : 1299),
      description: p.description || "",
      image: gallery[0] || p.image || "",
      images: gallery,
      gallery,
      details: Array.isArray(p.details) ? p.details : [],
      specs: Array.isArray(p.specs) ? p.specs : [],
      delivery: p.delivery || "",
      customization: p.customization || "",
      active: true,
      isActive: true,
      featured: order <= 4,
      displayOrder: order,
      videoUrl: (p as any).videoUrl || "",
      duration: (p as any).duration || "",
      isDeleted: false,
    });
    importedCount++;
  }

  for (let i = 0; i < digitalInvitations.length; i++) {
    await importProduct(digitalInvitations[i]!, digitalRoot, "digital", i + 1);
  }

  const saveTheDateCat = subcategoryMap.get("save the date");
  if (
    saveTheDateCat &&
    digitalInvitations[0]?.image &&
    (!saveTheDateCat.image || saveTheDateCat.image.includes("unsplash.com"))
  ) {
    saveTheDateCat.image = digitalInvitations[0].image;
    await saveTheDateCat.save();
  }

  for (let i = 0; i < stationery.length; i++) {
    await importProduct(stationery[i]!, stationeryRoot, "stationery", i + 1);
  }

  for (let i = 0; i < videoInvitations.length; i++) {
    await importProduct(videoInvitations[i] as any, videoRoot, "video", i + 1);
  }

  for (let i = 0; i < physicalCards.length; i++) {
    await importProduct(physicalCards[i] as any, physicalRoot, "cards", i + 1);
  }

  meta.initialized = true;
  await meta.save();

  const updatedCategoriesCount = await CategoryModel.countDocuments({ isDeleted: { $ne: true } });
  const updatedProductsCount = await ProductModel.countDocuments({ isDeleted: { $ne: true } });

  return {
    message:
      importedCount > 0
        ? `Synced ${importedCount} new items into MongoDB. Existing edits and deletions were preserved.`
        : "Catalogue is up to date in MongoDB. No duplicates added and deleted items stayed removed.",
    categoriesCount: updatedCategoriesCount,
    productsCount: updatedProductsCount,
    importedCount,
  };
}
