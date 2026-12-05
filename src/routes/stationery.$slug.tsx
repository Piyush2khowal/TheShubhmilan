import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";

import {
  SubcategoryCatalogue,
  type CatalogueSection,
} from "@/components/shubhpatra/catalogue-page";
import { Contact, SiteFooter } from "@/components/shubhpatra/contact";
import { ProductModal } from "@/components/shubhpatra/product-modal";
import { SiteHeader } from "@/components/shubhpatra/site-header";
import { toBaseProduct, useAdminCatalogue, useCatalogueTree } from "@/hooks/use-admin-catalogue";
import { listPublicProducts, type AdminProduct } from "@/lib/product.server";
import {
  stationerySubcategories,
  stationerySubcategoryDesigns,
  type BaseProduct,
} from "@/data/products";
import { topUpSubcategory } from "@/data/design-generator";
import { slugify } from "@/lib/product.shared";

function formatFallbackTitle(slug: string) {
  return slug
    .split("-")
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

export const Route = createFileRoute("/stationery/$slug")({
  head: ({ params }) => {
    const rawSlug = params.slug || "";
    const matchedStatic = stationerySubcategories.find((s) => slugify(s) === rawSlug);
    const formatted = matchedStatic || formatFallbackTitle(rawSlug || "Collection");

    return {
      meta: [
        { title: `${formatted} — Stationery | The Shubhmilan` },
        {
          name: "description",
          content: `Browse our curated collection of ${formatted} wedding stationery designs.`,
        },
        { property: "og:title", content: `${formatted} — Stationery | The Shubhmilan` },
        {
          property: "og:description",
          content: `Browse our curated collection of ${formatted} wedding stationery designs.`,
        },
      ],
    };
  },
  component: StationerySubcategoryPage,
});

function StationerySubcategoryPage() {
  const { slug } = Route.useParams();
  const [product, setProduct] = useState<BaseProduct | null>(null);
  const [dbProducts, setDbProducts] = useState<AdminProduct[] | null>(null);
  const [dbFailed, setDbFailed] = useState(false);

  const { tree } = useCatalogueTree();
  const adminCatalogue = useAdminCatalogue();

  useEffect(() => {
    let mounted = true;
    setDbProducts(null);
    setDbFailed(false);
    void listPublicProducts({ data: { categorySlug: slug } })
      .then((items) => {
        if (mounted && Array.isArray(items)) {
          setDbProducts(items);
        }
      })
      .catch(() => {
        if (mounted) setDbFailed(true);
      });

    return () => {
      mounted = false;
    };
  }, [slug]);

  // Resolve canonical subcategory metadata
  const stationeryRoot = useMemo(() => {
    return tree?.categories.find(
      (c) => c.slug === "stationery" || c.name.toLowerCase().includes("stationery"),
    );
  }, [tree]);

  const matchedTreeSub = useMemo(() => {
    return stationeryRoot?.subcategories.find(
      (sc) => sc.slug === slug || slugify(sc.name) === slug,
    );
  }, [stationeryRoot, slug]);

  const matchedStaticSub = useMemo(() => {
    return stationerySubcategories.find((s) => slugify(s) === slug);
  }, [slug]);

  const canonicalTitle = matchedTreeSub?.name || matchedStaticSub || formatFallbackTitle(slug);

  const section: CatalogueSection = useMemo(
    () => ({
      group: "Stationery",
      subcategory: canonicalTitle,
      slug,
      ...(matchedTreeSub?.image ? { image: matchedTreeSub.image } : {}),
    }),
    [canonicalTitle, slug, matchedTreeSub?.image],
  );

  const designs: BaseProduct[] = useMemo(() => {
    // 1. If MongoDB responded, return the exact MongoDB products (never pad/top-up with fake designs!)
    if (dbProducts !== null) {
      return dbProducts.map(toBaseProduct);
    }

    // 2. If admin catalogue already loaded from MongoDB, filter from it directly
    if (adminCatalogue.loaded) {
      return adminCatalogue.stationery.filter((p) => {
        const sub = p.subcategory ?? "";
        return (
          slugify(sub) === slug ||
          sub.toLowerCase() === canonicalTitle.toLowerCase()
        );
      });
    }

    // 3. Only fall back to curated/generated stationery when DB is offline
    if (dbFailed) {
      return topUpSubcategory(stationerySubcategoryDesigns(canonicalTitle), {
        category: "stationery",
        subcategory: canonicalTitle,
        basePrice: 220,
        titleSuffix: "Design",
      });
    }

    return [];
  }, [dbProducts, dbFailed, adminCatalogue.loaded, adminCatalogue.stationery, slug, canonicalTitle]);

  return (
    <div className="bg-ivory min-h-screen">
      <SiteHeader />
      <main>
        <SubcategoryCatalogue
          basePath="/stationery"
          categoryLabel="Stationery"
          section={section}
          designs={designs}
          onOpen={setProduct}
        />
        <Contact />
      </main>
      <SiteFooter />
      <ProductModal product={product} onClose={() => setProduct(null)} />
    </div>
  );
}
