/**
 * Admin Dashboard — The Shubhmilan Catalogue CMS
 *
 * Designed for simple, code-free management by non-technical users:
 * - Upload single or multiple photos directly from laptop (preview, replace, delete, reorder)
 * - Add, edit, duplicate and delete designs/products (prices, descriptions, photos, details)
 * - Create, edit and delete categories and subcategories
 * - All changes persist permanently in MongoDB (no hardcoded catalogue overrides)
 * - Safe Sync & Duplicate Cleanup
 */

import { createFileRoute } from "@tanstack/react-router";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Edit3,
  ExternalLink,
  Eye,
  EyeOff,
  FolderOpen,
  FolderPlus,
  ImagePlus,
  LayoutGrid,
  LockKeyhole,
  LogIn,
  LogOut,
  Package,
  Plus,
  RefreshCw,
  Replace,
  Search,
  Settings,
  Sparkles,
  Star,
  Tag,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import {
  type ChangeEvent,
  type DragEvent,
  type FormEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import {
  cleanAdminDuplicates,
  createAdminCategory,
  createAdminProduct,
  deleteAdminCategory,
  deleteAdminProduct,
  duplicateAdminProduct,
  fallbackImage,
  getAdminDuplicateCount,
  getAdminSession,
  getUploadStorageStatus,
  listAdminCategories,
  listAdminProducts,
  loginAdmin,
  logoutAdmin,
  seedAdminCatalogue,
  toggleAdminCategoryActive,
  toggleAdminProductActive,
  updateAdminCategory,
  updateAdminProduct,
  uploadAdminImage,
  type AdminCategory,
  type AdminProduct,
} from "@/lib/product.server";

export const Route = createFileRoute("/admin")({
  head: () => ({ meta: [{ title: "Admin Dashboard — The Shubhmilan" }] }),
  component: AdminPage,
});

/* ------------------------------------------------------------------ */
/* TYPES & HELPERS                                                     */
/* ------------------------------------------------------------------ */

type Tab = "products" | "categories" | "subcategories";

interface GalleryPhoto {
  /** Local blob URL while uploading, or permanent URL once saved */
  preview: string;
  /** Permanent URL (/api/media/... or https://res.cloudinary.com/...) */
  url: string;
  file?: File | undefined;
  uploading?: boolean | undefined;
  error?: string | undefined;
}

function errorMessage(err: unknown) {
  return err instanceof Error ? err.message : "Something went wrong. Please try again.";
}

function readFileAsDataUri(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("Failed to read file."));
    reader.readAsDataURL(file);
  });
}

/**
 * Optimizes very large images (> 3.2 MB) client-side so uploads from laptop
 * always stay well under serverless body limits while preserving crisp quality.
 */
async function prepareImageDataUri(file: File): Promise<string> {
  const rawUri = await readFileAsDataUri(file);
  if (file.size <= 3.2 * 1024 * 1024) {
    return rawUri;
  }

  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const maxDim = 2000;
      let { width, height } = img;
      if (width > maxDim || height > maxDim) {
        const scale = maxDim / Math.max(width, height);
        width = Math.round(width * scale);
        height = Math.round(height * scale);
      }
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        resolve(rawUri);
        return;
      }
      ctx.drawImage(img, 0, 0, width, height);
      const outputType = file.type === "image/png" ? "image/png" : "image/jpeg";
      resolve(canvas.toDataURL(outputType, 0.88));
    };
    img.onerror = () => resolve(rawUri);
    img.src = rawUri;
  });
}

function inferTypeFromCategoryName(name: string): "digital" | "stationery" | "video" | "cards" {
  const lower = name.toLowerCase();
  if (lower.includes("video")) return "video";
  if (lower.includes("station")) return "stationery";
  if (lower.includes("physical") || lower.includes("card")) return "cards";
  return "digital";
}

const inputCls =
  "w-full border border-gold/40 focus:border-brown bg-cream px-3 py-2.5 text-sm outline-none transition-colors rounded";
const labelCls = "block text-[0.68rem] tracking-[0.18em] uppercase text-taupe mb-1.5 font-medium";

/* ------------------------------------------------------------------ */
/* PHOTO UPLOAD WIDGET (Single/Multi, Preview, Replace, Delete, Order) */
/* ------------------------------------------------------------------ */

function PhotoUploader({
  photos,
  onChange,
  maxPhotos = 5,
  label = "Photos",
  hint,
  folder = "shubhmilan/products",
}: {
  photos: GalleryPhoto[];
  onChange: (next: GalleryPhoto[]) => void;
  maxPhotos?: number;
  label?: string;
  hint?: string;
  folder?: string;
}) {
  const addInputRef = useRef<HTMLInputElement>(null);
  const replaceInputRef = useRef<HTMLInputElement>(null);
  const replaceIdxRef = useRef<number | null>(null);
  const [dragging, setDragging] = useState(false);

  // Keep a mutable ref to latest photos so concurrent uploads never stomp each other
  const photosRef = useRef<GalleryPhoto[]>(photos);
  photosRef.current = photos;

  async function uploadSingleIntoSlot(file: File, targetIndex: number) {
    try {
      const dataUri = await prepareImageDataUri(file);
      const res = await uploadAdminImage({
        data: { dataUri, folder, filename: file.name },
      });
      const latest = [...photosRef.current];
      const existing = latest[targetIndex];
      if (!existing) return;
      if (existing.preview.startsWith("blob:")) {
        URL.revokeObjectURL(existing.preview);
      }
      latest[targetIndex] = {
        preview: res.url,
        url: res.url,
        uploading: false,
      };
      photosRef.current = latest;
      onChange(latest);
    } catch (err) {
      const latest = [...photosRef.current];
      const existing = latest[targetIndex];
      if (!existing) return;
      latest[targetIndex] = {
        ...existing,
        uploading: false,
        error: errorMessage(err),
      };
      photosRef.current = latest;
      onChange(latest);
    }
  }

  async function handleAddFiles(fileList: FileList | null) {
    if (!fileList || fileList.length === 0) return;
    const current = photosRef.current;
    const slotsLeft = maxPhotos - current.length;
    if (slotsLeft <= 0) return;

    const files = Array.from(fileList)
      .filter((f) => f.type.startsWith("image/"))
      .slice(0, slotsLeft);
    if (files.length === 0) return;

    const startIdx = current.length;
    const pending: GalleryPhoto[] = files.map((file) => ({
      preview: URL.createObjectURL(file),
      url: "",
      file,
      uploading: true,
    }));

    const next = [...current, ...pending];
    photosRef.current = next;
    onChange(next);

    await Promise.all(files.map((file, offset) => uploadSingleIntoSlot(file, startIdx + offset)));
  }

  async function handleReplaceFile(fileList: FileList | null) {
    const idx = replaceIdxRef.current;
    replaceIdxRef.current = null;
    if (idx === null || !fileList || fileList.length === 0) return;
    const file = fileList[0];
    if (!file || !file.type.startsWith("image/")) return;

    const current = [...photosRef.current];
    const old = current[idx];
    if (old?.preview.startsWith("blob:")) {
      URL.revokeObjectURL(old.preview);
    }
    current[idx] = {
      preview: URL.createObjectURL(file),
      url: "",
      file,
      uploading: true,
    };
    photosRef.current = current;
    onChange(current);

    await uploadSingleIntoSlot(file, idx);
  }

  function removePhoto(idx: number) {
    const current = [...photosRef.current];
    const target = current[idx];
    if (target?.preview.startsWith("blob:")) {
      URL.revokeObjectURL(target.preview);
    }
    current.splice(idx, 1);
    photosRef.current = current;
    onChange(current);
  }

  function movePhoto(from: number, to: number) {
    const current = [...photosRef.current];
    if (to < 0 || to >= current.length) return;
    const [item] = current.splice(from, 1);
    if (!item) return;
    current.splice(to, 0, item);
    photosRef.current = current;
    onChange(current);
  }

  function retryPhoto(idx: number) {
    const item = photosRef.current[idx];
    if (!item?.file) return;
    const current = [...photosRef.current];
    current[idx] = { ...item, uploading: true, error: undefined };
    photosRef.current = current;
    onChange(current);
    void uploadSingleIntoSlot(item.file, idx);
  }

  function onDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setDragging(false);
    void handleAddFiles(e.dataTransfer.files);
  }

  return (
    <div>
      <div className="flex items-baseline justify-between gap-2 mb-1.5">
        <span className={labelCls + " mb-0"}>{label}</span>
        <span className="text-[11px] text-taupe">
          {photos.length} / {maxPhotos} uploaded
        </span>
      </div>
      {hint && <p className="text-xs text-taupe mb-2.5">{hint}</p>}

      {/* Hidden inputs */}
      <input
        ref={addInputRef}
        type="file"
        multiple={maxPhotos > 1}
        accept="image/*"
        className="hidden"
        onChange={(e: ChangeEvent<HTMLInputElement>) => {
          void handleAddFiles(e.target.files);
          e.target.value = "";
        }}
      />
      <input
        ref={replaceInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e: ChangeEvent<HTMLInputElement>) => {
          void handleReplaceFile(e.target.files);
          e.target.value = "";
        }}
      />

      {/* Upload Dropzone */}
      {photos.length < maxPhotos && (
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={onDrop}
          onClick={() => addInputRef.current?.click()}
          className={`border-2 border-dashed rounded-md px-4 py-5 text-center cursor-pointer transition-colors ${
            dragging
              ? "border-brown bg-gold/10"
              : "border-gold/45 bg-cream/40 hover:border-brown hover:bg-cream/80"
          }`}
        >
          <ImagePlus className="mx-auto h-7 w-7 text-gold mb-1.5" />
          <p className="text-sm font-medium text-brown">
            Click to choose {maxPhotos > 1 ? "one or more photos" : "a photo"} from your laptop
          </p>
          <p className="text-xs text-taupe mt-0.5">
            Or drag &amp; drop JPG, PNG or WEBP files here
          </p>
        </div>
      )}

      {/* Photo Grid with Preview, Replace, Reorder, Delete */}
      {photos.length > 0 && (
        <div className="mt-3 grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-3">
          {photos.map((photo, idx) => (
            <div
              key={`${photo.preview}-${idx}`}
              className={`border rounded-md overflow-hidden bg-white flex flex-col ${
                idx === 0 ? "border-brown ring-1 ring-brown/25" : "border-gold/30"
              }`}
            >
              <div className="relative aspect-square bg-cream">
                <img
                  src={photo.preview}
                  alt={`Photo ${idx + 1}`}
                  className="w-full h-full object-cover"
                />

                {/* Slot badge */}
                <span
                  className={`absolute top-1.5 left-1.5 text-[10px] px-1.5 py-0.5 rounded font-medium ${
                    idx === 0
                      ? "bg-brown text-cream"
                      : "bg-black/65 text-white"
                  }`}
                >
                  {idx === 0 ? (maxPhotos > 1 ? "Cover #1" : "Photo") : `#${idx + 1}`}
                </span>

                {/* Upload status */}
                {photo.uploading && (
                  <div className="absolute inset-0 bg-white/75 flex flex-col items-center justify-center gap-1 p-2">
                    <Upload className="h-4 w-4 text-brown animate-bounce" />
                    <span className="text-[11px] font-medium text-brown">Uploading…</span>
                  </div>
                )}

                {photo.url && !photo.uploading && !photo.error && (
                  <span
                    title="Saved permanently"
                    className="absolute top-1.5 right-1.5 bg-white/90 rounded-full p-0.5"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5 text-green-600" />
                  </span>
                )}

                {photo.error && (
                  <div className="absolute inset-0 bg-red-900/75 text-white p-2 flex flex-col items-center justify-center text-center gap-1.5">
                    <span className="text-[10px] leading-tight">Upload failed</span>
                    <button
                      type="button"
                      onClick={() => retryPhoto(idx)}
                      className="text-[10px] bg-white text-red-700 px-2 py-0.5 rounded font-medium cursor-pointer"
                    >
                      Retry
                    </button>
                  </div>
                )}
              </div>

              {/* Action bar under thumbnail — always visible so non-technical users don't have to guess */}
              <div className="flex items-center justify-between gap-1 px-1.5 py-1.5 bg-cream/60 border-t border-gold/20">
                <div className="flex items-center gap-0.5">
                  {maxPhotos > 1 && (
                    <>
                      <button
                        type="button"
                        onClick={() => movePhoto(idx, idx - 1)}
                        disabled={idx === 0}
                        title="Move left"
                        className="p-1 text-brown hover:bg-white rounded disabled:opacity-25 cursor-pointer"
                      >
                        <ArrowLeft className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => movePhoto(idx, idx + 1)}
                        disabled={idx === photos.length - 1}
                        title="Move right"
                        className="p-1 text-brown hover:bg-white rounded disabled:opacity-25 cursor-pointer"
                      >
                        <ArrowRight className="h-3 w-3" />
                      </button>
                    </>
                  )}
                </div>
                <div className="flex items-center gap-0.5">
                  {maxPhotos > 1 && idx > 0 && (
                    <button
                      type="button"
                      onClick={() => movePhoto(idx, 0)}
                      title="Make Cover Photo"
                      className="px-1.5 py-0.5 text-[10px] text-brown hover:bg-white rounded cursor-pointer font-medium"
                    >
                      Cover
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      replaceIdxRef.current = idx;
                      replaceInputRef.current?.click();
                    }}
                    title="Replace this photo"
                    className="p-1 text-taupe hover:text-brown hover:bg-white rounded cursor-pointer"
                  >
                    <Replace className="h-3 w-3" />
                  </button>
                  <button
                    type="button"
                    onClick={() => removePhoto(idx)}
                    title="Delete photo"
                    className="p-1 text-taupe hover:text-red-600 hover:bg-red-50 rounded cursor-pointer"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* NOTICE & CONFIRM DIALOG                                             */
/* ------------------------------------------------------------------ */

function Notice({
  message,
  type,
  onClose,
}: {
  message: string;
  type: "success" | "error";
  onClose: () => void;
}) {
  return (
    <div
      role="status"
      className={`flex items-start gap-3 rounded-md px-4 py-3 text-sm shadow-sm ${
        type === "success"
          ? "bg-green-50 border border-green-200 text-green-900"
          : "bg-red-50 border border-red-300 text-red-900"
      }`}
    >
      {type === "success" ? (
        <CheckCircle2 className="h-4 w-4 mt-0.5 flex-shrink-0 text-green-600" />
      ) : (
        <AlertCircle className="h-4 w-4 mt-0.5 flex-shrink-0 text-red-600" />
      )}
      <span className="flex-1">{message}</span>
      <button onClick={onClose} className="flex-shrink-0 text-current/60 hover:text-current cursor-pointer">
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}

function ConfirmDialog({
  title,
  message,
  confirmLabel = "Delete",
  onConfirm,
  onCancel,
  busy = false,
}: {
  title: string;
  message: string;
  confirmLabel?: string;
  onConfirm: () => void;
  onCancel: () => void;
  busy?: boolean;
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-[1px]">
      <div className="bg-white border border-gold/35 rounded-lg shadow-xl max-w-sm w-full p-6">
        <AlertCircle className="h-10 w-10 text-red-500 mx-auto mb-3" />
        <h3 className="text-center text-base font-semibold text-brown mb-1.5">{title}</h3>
        <p className="text-center text-sm text-taupe mb-6 leading-relaxed">{message}</p>
        <div className="flex gap-3">
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="flex-1 border border-brown/40 px-4 py-2 text-xs uppercase tracking-widest text-brown hover:bg-cream cursor-pointer rounded"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onConfirm}
            className="flex-1 bg-red-600 hover:bg-red-700 px-4 py-2 text-xs uppercase tracking-widest text-white cursor-pointer rounded disabled:opacity-60"
          >
            {busy ? "Working…" : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* ADMIN PAGE ROOT                                                     */
/* ------------------------------------------------------------------ */

const blankProductForm = {
  name: "",
  collection: "",
  categoryId: "",
  type: "digital",
  price: 1299,
  description: "",
  details: ["", "", "", ""],
  specs: [
    { label: "Format", value: "PDF + JPG" },
    { label: "Turnaround", value: "2–3 working days" },
  ],
  delivery: "Delivered within 2–3 working days via WhatsApp and email.",
  customization: "Names, wedding dates, family details and colours are customizable.",
  active: true,
  featured: false,
  displayOrder: 0,
  videoUrl: "",
  duration: "",
};

const blankCategoryForm = {
  name: "",
  description: "",
  active: true,
  displayOrder: 0,
};

const blankSubForm = {
  name: "",
  parentId: "",
  description: "",
  active: true,
  displayOrder: 0,
};

function AdminPage() {
  const [adminName, setAdminName] = useState<string | null>(null);
  const [authChecking, setAuthChecking] = useState(true);

  const [categories, setCategories] = useState<AdminCategory[]>([]);
  const [products, setProducts] = useState<AdminProduct[]>([]);
  const [duplicateCount, setDuplicateCount] = useState(0);
  const [storageProvider, setStorageProvider] = useState<"cloudinary" | "mongodb" | null>(null);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [syncing, setSyncing] = useState(false);

  const [notice, setNotice] = useState<{ message: string; type: "success" | "error" } | null>(null);
  const [showDbHelp, setShowDbHelp] = useState(false);

  const [activeTab, setActiveTab] = useState<Tab>("products");

  // Modals
  const [prodModalOpen, setProdModalOpen] = useState(false);
  const [catModalOpen, setCatModalOpen] = useState(false);
  const [subModalOpen, setSubModalOpen] = useState(false);

  const [prodEditingId, setProdEditingId] = useState<string | null>(null);
  const [catEditingId, setCatEditingId] = useState<string | null>(null);
  const [subEditingId, setSubEditingId] = useState<string | null>(null);

  const [prodForm, setProdForm] = useState(blankProductForm);
  const [prodPhotos, setProdPhotos] = useState<GalleryPhoto[]>([]);
  const [showAdvanced, setShowAdvanced] = useState(false);

  const [catForm, setCatForm] = useState(blankCategoryForm);
  const [catPhotos, setCatPhotos] = useState<GalleryPhoto[]>([]);

  const [subForm, setSubForm] = useState(blankSubForm);
  const [subPhotos, setSubPhotos] = useState<GalleryPhoto[]>([]);

  // Filters
  const [prodSearch, setProdSearch] = useState("");
  const [prodFilterCat, setProdFilterCat] = useState("all");
  const [prodFilterStatus, setProdFilterStatus] = useState<"all" | "live" | "hidden">("all");
  const [subFilterParent, setSubFilterParent] = useState("all");

  // Confirm delete dialog
  const [confirmDelete, setConfirmDelete] = useState<null | {
    kind: "product" | "category" | "subcategory";
    id: string;
    name: string;
    extraMessage?: string | undefined;
  }>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [cats, prods, dupRes, storageRes] = await Promise.all([
        listAdminCategories(),
        listAdminProducts(),
        getAdminDuplicateCount().catch(() => ({ count: 0 })),
        getUploadStorageStatus().catch(() => null),
      ]);
      setCategories(cats);
      setProducts(prods);
      setDuplicateCount(dupRes.count);
      if (storageRes) setStorageProvider(storageRes.provider);
    } catch (err) {
      const msg = errorMessage(err);
      setNotice({ message: msg, type: "error" });
      if (msg.includes("MONGODB") || msg.includes("Atlas") || msg.includes("Hostname")) {
        setShowDbHelp(true);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void getAdminSession()
      .then((session) => {
        if (session) {
          setAdminName(session.username);
          void loadData();
        } else {
          setLoading(false);
        }
      })
      .catch((err) => {
        setNotice({ message: errorMessage(err), type: "error" });
        setLoading(false);
      })
      .finally(() => setAuthChecking(false));
  }, [loadData]);

  async function signOut() {
    await logoutAdmin();
    setAdminName(null);
    setCategories([]);
    setProducts([]);
  }

  /* ---- derived lists & counts ---- */
  const rootCategories = useMemo(
    () => categories.filter((c) => c.type === "category" && !c.isDeleted),
    [categories],
  );
  const subcategories = useMemo(
    () => categories.filter((c) => c.type === "subcategory" && !c.isDeleted),
    [categories],
  );
  const activeProducts = useMemo(() => products.filter((p) => !p.isDeleted), [products]);

  const subcategoryIdsByParent = useMemo(() => {
    const map = new Map<string, Set<string>>();
    for (const sub of subcategories) {
      if (!sub.parentId) continue;
      if (!map.has(sub.parentId)) map.set(sub.parentId, new Set());
      map.get(sub.parentId)!.add(sub.id);
    }
    return map;
  }, [subcategories]);

  const countForSubcategory = useCallback(
    (subId: string) =>
      activeProducts.filter(
        (p) => p.categoryId === subId || (!p.categoryId && p.parentId === subId),
      ).length,
    [activeProducts],
  );

  const countForCategory = useCallback(
    (catId: string) => {
      const childIds = subcategoryIdsByParent.get(catId) ?? new Set<string>();
      return activeProducts.filter(
        (p) => p.categoryId === catId || childIds.has(p.categoryId) || p.parentId === catId,
      ).length;
    },
    [activeProducts, subcategoryIdsByParent],
  );

  const filteredProducts = useMemo(() => {
    let list = activeProducts;

    if (prodFilterCat !== "all") {
      if (prodFilterCat === "uncategorized") {
        list = list.filter((p) => !p.categoryId);
      } else {
        const childIds = subcategoryIdsByParent.get(prodFilterCat) ?? new Set<string>();
        list = list.filter(
          (p) =>
            p.categoryId === prodFilterCat ||
            childIds.has(p.categoryId) ||
            p.parentId === prodFilterCat,
        );
      }
    }

    if (prodFilterStatus === "live") {
      list = list.filter((p) => p.active);
    } else if (prodFilterStatus === "hidden") {
      list = list.filter((p) => !p.active);
    }

    if (prodSearch.trim()) {
      const q = prodSearch.trim().toLowerCase();
      list = list.filter(
        (p) =>
          p.name.toLowerCase().includes(q) ||
          (p.collection || "").toLowerCase().includes(q) ||
          (p.categoryName || "").toLowerCase().includes(q) ||
          (p.parentCategoryName || "").toLowerCase().includes(q),
      );
    }

    return list;
  }, [activeProducts, prodFilterCat, prodFilterStatus, prodSearch, subcategoryIdsByParent]);

  /* ---- product actions ---- */
  function openAddProduct() {
    const defaultSub = subcategories[0] || rootCategories[0];
    const defaultType = defaultSub
      ? inferTypeFromCategoryName(`${defaultSub.parentName || ""} ${defaultSub.name}`)
      : "digital";

    setProdForm({
      ...blankProductForm,
      categoryId: defaultSub ? defaultSub.id : "",
      type: defaultType,
      displayOrder: activeProducts.length + 1,
    });
    setProdPhotos([]);
    setProdEditingId(null);
    setShowAdvanced(false);
    setProdModalOpen(true);
  }

  function openEditProduct(p: AdminProduct) {
    setProdForm({
      name: p.name,
      collection: p.collection || "",
      categoryId: p.categoryId || "",
      type: p.type || "digital",
      price: p.price,
      description: p.description,
      details: p.details.length ? [...p.details, "", "", "", ""].slice(0, 4) : ["", "", "", ""],
      specs: p.specs.length
        ? [...p.specs]
        : [
            { label: "Format", value: "PDF + JPG" },
            { label: "Turnaround", value: "2–3 working days" },
          ],
      delivery: p.delivery || blankProductForm.delivery,
      customization: p.customization || blankProductForm.customization,
      active: p.active,
      featured: p.featured,
      displayOrder: p.displayOrder || 0,
      videoUrl: p.videoUrl || "",
      duration: p.duration || "",
    });

    const rawUrls = Array.from(
      new Set([p.image, ...(p.images || []), ...(p.gallery || [])].filter(Boolean)),
    );
    const nonFallback = rawUrls.filter((u) => u !== fallbackImage);
    const initialUrls = (nonFallback.length > 0 ? nonFallback : rawUrls).slice(0, 5);

    setProdPhotos(initialUrls.map((url) => ({ preview: url, url })));
    setProdEditingId(p.id);
    setShowAdvanced(false);
    setProdModalOpen(true);
  }

  function handleProductCategoryChange(selectedId: string) {
    const chosen = categories.find((c) => c.id === selectedId);
    const nextType = chosen
      ? inferTypeFromCategoryName(`${chosen.parentName || ""} ${chosen.name}`)
      : prodForm.type;
    setProdForm((prev) => ({
      ...prev,
      categoryId: selectedId,
      type: nextType,
    }));
  }

  async function saveProduct(e: FormEvent) {
    e.preventDefault();
    if (prodPhotos.some((i) => i.uploading)) {
      setNotice({ message: "Please wait — photos are still uploading.", type: "error" });
      return;
    }
    if (prodPhotos.some((i) => i.error)) {
      setNotice({
        message: "One or more photos failed to upload. Please retry or remove them first.",
        type: "error",
      });
      return;
    }

    setSaving(true);
    setNotice(null);
    try {
      const uploadedUrls = prodPhotos.map((p) => p.url).filter(Boolean);
      const primaryImage = uploadedUrls[0] || "";

      const selectedCat = categories.find((c) => c.id === prodForm.categoryId);

      const payload = {
        name: prodForm.name,
        title: prodForm.name,
        collection: prodForm.collection,
        categoryId: prodForm.categoryId || null,
        parentId: selectedCat?.parentId || prodForm.categoryId || null,
        category: selectedCat?.name || "Uncategorized",
        type: prodForm.videoUrl ? "video" : prodForm.type,
        price: Number(prodForm.price) || 0,
        description: prodForm.description,
        image: primaryImage,
        images: uploadedUrls,
        gallery: uploadedUrls,
        details: prodForm.details.map((d) => d.trim()).filter(Boolean),
        specs: prodForm.specs.filter((s) => s.label.trim() && s.value.trim()),
        delivery: prodForm.delivery,
        customization: prodForm.customization,
        active: prodForm.active,
        isActive: prodForm.active,
        featured: prodForm.featured,
        displayOrder: Number(prodForm.displayOrder) || 0,
        videoUrl: prodForm.videoUrl || "",
        duration: prodForm.duration || "",
      };

      if (prodEditingId) {
        const updated = await updateAdminProduct({ data: { ...payload, id: prodEditingId } });
        setProducts((prev) => prev.map((p) => (p.id === prodEditingId ? updated : p)));
        setNotice({ message: `"${updated.name}" updated and saved to MongoDB.`, type: "success" });
      } else {
        const created = await createAdminProduct({ data: payload });
        setProducts((prev) => [created, ...prev]);
        setNotice({ message: `"${created.name}" added to your catalogue.`, type: "success" });
      }
      setProdModalOpen(false);
    } catch (err) {
      setNotice({ message: errorMessage(err), type: "error" });
    } finally {
      setSaving(false);
    }
  }

  async function duplicateProduct(id: string) {
    setSaving(true);
    try {
      const copy = await duplicateAdminProduct({ data: { id } });
      setProducts((prev) => [copy, ...prev]);
      setNotice({ message: `Duplicated as "${copy.name}".`, type: "success" });
    } catch (err) {
      setNotice({ message: errorMessage(err), type: "error" });
    } finally {
      setSaving(false);
    }
  }

  async function toggleProduct(id: string) {
    try {
      const updated = await toggleAdminProductActive({ data: { id } });
      setProducts((prev) => prev.map((p) => (p.id === id ? updated : p)));
    } catch (err) {
      setNotice({ message: errorMessage(err), type: "error" });
    }
  }

  /* ---- category & subcategory actions ---- */
  function openAddCategory() {
    setCatForm({ ...blankCategoryForm, displayOrder: rootCategories.length + 1 });
    setCatPhotos([]);
    setCatEditingId(null);
    setCatModalOpen(true);
  }

  function openAddSubcategory(defaultParentId = "") {
    setSubForm({
      ...blankSubForm,
      parentId: defaultParentId || rootCategories[0]?.id || "",
      displayOrder: subcategories.length + 1,
    });
    setSubPhotos([]);
    setSubEditingId(null);
    setSubModalOpen(true);
  }

  function openEditCategory(c: AdminCategory) {
    const initialPhotos: GalleryPhoto[] =
      c.image && c.image !== fallbackImage ? [{ preview: c.image, url: c.image }] : [];

    if (c.type === "subcategory") {
      setSubForm({
        name: c.name,
        parentId: c.parentId || "",
        description: c.description,
        active: c.active,
        displayOrder: c.displayOrder,
      });
      setSubPhotos(initialPhotos);
      setSubEditingId(c.id);
      setSubModalOpen(true);
    } else {
      setCatForm({
        name: c.name,
        description: c.description,
        active: c.active,
        displayOrder: c.displayOrder,
      });
      setCatPhotos(initialPhotos);
      setCatEditingId(c.id);
      setCatModalOpen(true);
    }
  }

  async function saveCategory(e: FormEvent) {
    e.preventDefault();
    if (catPhotos.some((i) => i.uploading)) {
      setNotice({ message: "Please wait — category photo is still uploading.", type: "error" });
      return;
    }
    setSaving(true);
    setNotice(null);
    try {
      const image = catPhotos[0]?.url || "";
      const payload = {
        name: catForm.name,
        type: "category" as const,
        parentId: null,
        description: catForm.description,
        image,
        active: catForm.active,
        displayOrder: Number(catForm.displayOrder) || 0,
      };
      if (catEditingId) {
        const updated = await updateAdminCategory({ data: { ...payload, id: catEditingId } });
        setCategories((prev) => prev.map((c) => (c.id === catEditingId ? updated : c)));
        setNotice({ message: `Category "${updated.name}" updated.`, type: "success" });
      } else {
        const created = await createAdminCategory({ data: payload });
        setCategories((prev) => [...prev, created]);
        setNotice({ message: `Category "${created.name}" created.`, type: "success" });
      }
      setCatModalOpen(false);
    } catch (err) {
      setNotice({ message: errorMessage(err), type: "error" });
    } finally {
      setSaving(false);
    }
  }

  async function saveSubcategory(e: FormEvent) {
    e.preventDefault();
    if (subPhotos.some((i) => i.uploading)) {
      setNotice({ message: "Please wait — subcategory photo is still uploading.", type: "error" });
      return;
    }
    setSaving(true);
    setNotice(null);
    try {
      const image = subPhotos[0]?.url || "";
      const payload = {
        name: subForm.name,
        type: "subcategory" as const,
        parentId: subForm.parentId || null,
        description: subForm.description,
        image,
        active: subForm.active,
        displayOrder: Number(subForm.displayOrder) || 0,
      };
      if (subEditingId) {
        const updated = await updateAdminCategory({ data: { ...payload, id: subEditingId } });
        setCategories((prev) => prev.map((c) => (c.id === subEditingId ? updated : c)));
        setNotice({ message: `Subcategory "${updated.name}" updated.`, type: "success" });
      } else {
        const created = await createAdminCategory({ data: payload });
        setCategories((prev) => [...prev, created]);
        setNotice({ message: `Subcategory "${created.name}" created.`, type: "success" });
      }
      setSubModalOpen(false);
    } catch (err) {
      setNotice({ message: errorMessage(err), type: "error" });
    } finally {
      setSaving(false);
    }
  }

  async function executeDelete() {
    if (!confirmDelete) return;
    setSaving(true);
    try {
      if (confirmDelete.kind === "product") {
        await deleteAdminProduct({ data: { id: confirmDelete.id, permanent: true } });
        setProducts((prev) => prev.filter((p) => p.id !== confirmDelete.id));
        setNotice({
          message: `"${confirmDelete.name}" deleted permanently (and will not return on Sync).`,
          type: "success",
        });
      } else {
        await deleteAdminCategory({ data: { id: confirmDelete.id, permanent: true } });
        await loadData();
        setNotice({ message: `"${confirmDelete.name}" deleted permanently.`, type: "success" });
      }
    } catch (err) {
      setNotice({ message: errorMessage(err), type: "error" });
    } finally {
      setSaving(false);
      setConfirmDelete(null);
    }
  }

  async function toggleCategory(id: string) {
    try {
      const updated = await toggleAdminCategoryActive({ data: { id } });
      setCategories((prev) => prev.map((c) => (c.id === id ? updated : c)));
    } catch (err) {
      setNotice({ message: errorMessage(err), type: "error" });
    }
  }

  /* ---- sync & duplicate cleanup ---- */
  async function syncCatalogue() {
    setSyncing(true);
    setNotice(null);
    try {
      const result = await seedAdminCatalogue({ data: { force: false } });
      setNotice({ message: result.message, type: "success" });
      await loadData();
    } catch (err) {
      setNotice({ message: errorMessage(err), type: "error" });
    } finally {
      setSyncing(false);
    }
  }

  async function handleCleanDuplicates() {
    setSaving(true);
    setNotice(null);
    try {
      const res = await cleanAdminDuplicates();
      setNotice({ message: res.message, type: "success" });
      await loadData();
    } catch (err) {
      setNotice({ message: errorMessage(err), type: "error" });
    } finally {
      setSaving(false);
    }
  }

  /* ---- render ---- */
  if (authChecking) return <AdminLoading />;
  if (!adminName) {
    return (
      <AdminLogin
        onSignedIn={(name) => {
          setAdminName(name);
          void loadData();
        }}
      />
    );
  }

  const totalLive = activeProducts.filter((p) => p.active).length;

  return (
    <main className="min-h-screen bg-[#F9F6F0] text-brown">
      {/* ===== HEADER ===== */}
      <header className="border-b border-gold/30 bg-white/90 backdrop-blur sticky top-0 z-30">
        <div className="mx-auto max-w-7xl flex flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div className="flex items-center gap-3">
            <Settings className="h-5 w-5 text-gold" />
            <div>
              <p className="text-[0.6rem] tracking-[0.3em] uppercase text-gold">The Shubhmilan</p>
              <h1 className="text-lg font-medium leading-none">Admin Dashboard</h1>
            </div>
            {storageProvider && (
              <span className="hidden md:inline-flex items-center gap-1 text-[10px] px-2 py-0.5 rounded-full bg-cream border border-gold/30 text-taupe">
                <CheckCircle2 className="h-3 w-3 text-green-600" />
                {storageProvider === "cloudinary" ? "Cloudinary Photo Storage" : "MongoDB Photo Storage"}
              </span>
            )}
          </div>

          <div className="flex items-center gap-2 sm:gap-3">
            <a
              href="/"
              target="_blank"
              rel="noreferrer"
              className="flex items-center gap-1.5 border border-gold/40 px-3 py-1.5 text-[11px] uppercase tracking-wider text-brown hover:border-brown rounded transition-colors"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">View Site</span>
            </a>
            <button
              onClick={() => void syncCatalogue()}
              disabled={syncing}
              title="Safely sync any missing initial items without restoring deleted items or creating duplicates"
              className="flex items-center gap-1.5 border border-gold/40 px-3 py-1.5 text-[11px] uppercase tracking-wider text-brown hover:border-brown disabled:opacity-50 cursor-pointer rounded transition-colors"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${syncing ? "animate-spin" : ""}`} />
              {syncing ? "Syncing…" : "Sync"}
            </button>
            <button
              onClick={() => void signOut()}
              className="flex items-center gap-1.5 bg-brown hover:bg-cocoa px-3 py-1.5 text-[11px] uppercase tracking-wider text-cream cursor-pointer rounded transition-colors"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Sign out</span>
            </button>
          </div>
        </div>
      </header>

      <div className="mx-auto max-w-7xl px-4 py-6 space-y-5">
        {/* ===== NOTICES & ALERTS ===== */}
        {notice && (
          <Notice message={notice.message} type={notice.type} onClose={() => setNotice(null)} />
        )}

        {duplicateCount > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950">
            <div className="flex items-center gap-2.5">
              <Sparkles className="h-4 w-4 text-amber-600 flex-shrink-0" />
              <span>
                Detected <strong>{duplicateCount}</strong> duplicate product{" "}
                {duplicateCount === 1 ? "entry" : "entries"} in MongoDB from earlier syncs.
              </span>
            </div>
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleCleanDuplicates()}
              className="bg-amber-700 hover:bg-amber-800 text-white px-3.5 py-1.5 rounded text-xs uppercase tracking-wider cursor-pointer disabled:opacity-60"
            >
              {saving ? "Cleaning…" : "Clean Up Duplicates"}
            </button>
          </div>
        )}

        {showDbHelp && (
          <div className="border border-amber-300 bg-amber-50 rounded-md p-4 text-sm text-amber-900">
            <p className="font-medium mb-1">MongoDB not connected</p>
            <p>
              Check that <code className="bg-amber-100 px-1 rounded">MONGODB_URI</code> in{" "}
              <code className="bg-amber-100 px-1 rounded">.env.local</code> is valid, then restart
              the server.
            </p>
            <button className="mt-2 text-xs underline cursor-pointer" onClick={() => setShowDbHelp(false)}>
              Dismiss
            </button>
          </div>
        )}

        {/* ===== SUMMARY STATS ===== */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {[
            { label: "Live Designs", value: totalLive, icon: Package, color: "text-brown" },
            { label: "Total Designs", value: activeProducts.length, icon: LayoutGrid, color: "text-taupe" },
            { label: "Categories", value: rootCategories.length, icon: FolderOpen, color: "text-gold" },
            { label: "Subcategories", value: subcategories.length, icon: Tag, color: "text-gold/80" },
          ].map((stat) => (
            <div
              key={stat.label}
              className="bg-white border border-gold/25 rounded-md p-4 flex items-center gap-3"
            >
              <stat.icon className={`h-6 w-6 ${stat.color}`} />
              <div>
                <p className="text-xl font-semibold leading-none">{stat.value}</p>
                <p className="text-[10px] text-taupe uppercase tracking-wider mt-1">{stat.label}</p>
              </div>
            </div>
          ))}
        </div>

        {/* ===== NAVIGATION TABS ===== */}
        <div className="flex flex-wrap gap-1 border-b border-gold/25">
          {(
            [
              { id: "products", label: `Designs (${activeProducts.length})`, icon: Package },
              { id: "categories", label: `Categories (${rootCategories.length})`, icon: FolderOpen },
              { id: "subcategories", label: `Subcategories (${subcategories.length})`, icon: Tag },
            ] as { id: Tab; label: string; icon: typeof Package }[]
          ).map((tab) => (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={`flex items-center gap-1.5 px-4 py-2.5 text-xs uppercase tracking-wider border-b-2 transition-colors cursor-pointer ${
                activeTab === tab.id
                  ? "border-brown text-brown font-semibold"
                  : "border-transparent text-taupe hover:text-brown"
              }`}
            >
              <tab.icon className="h-3.5 w-3.5" />
              {tab.label}
            </button>
          ))}
        </div>

        {/* ===== TAB 1: PRODUCTS / DESIGNS ===== */}
        {activeTab === "products" && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-3">
              <div className="relative flex-1 min-w-48">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-taupe" />
                <input
                  value={prodSearch}
                  onChange={(e) => setProdSearch(e.target.value)}
                  placeholder="Search by design name or category…"
                  className="w-full border border-gold/30 bg-white pl-8 pr-3 py-2 text-sm outline-none focus:border-brown rounded"
                />
              </div>

              <select
                value={prodFilterCat}
                onChange={(e) => setProdFilterCat(e.target.value)}
                className="border border-gold/30 bg-white px-3 py-2 text-sm outline-none focus:border-brown rounded"
              >
                <option value="all">All categories</option>
                {rootCategories.map((cat) => {
                  const subs = subcategories.filter((s) => s.parentId === cat.id);
                  return (
                    <optgroup key={cat.id} label={cat.name}>
                      <option value={cat.id}>All in {cat.name}</option>
                      {subs.map((sub) => (
                        <option key={sub.id} value={sub.id}>
                          ↳ {sub.name}
                        </option>
                      ))}
                    </optgroup>
                  );
                })}
                <option value="uncategorized">Uncategorized</option>
              </select>

              <select
                value={prodFilterStatus}
                onChange={(e) => setProdFilterStatus(e.target.value as "all" | "live" | "hidden")}
                className="border border-gold/30 bg-white px-3 py-2 text-sm outline-none focus:border-brown rounded"
              >
                <option value="all">All status</option>
                <option value="live">Live only</option>
                <option value="hidden">Hidden only</option>
              </select>

              <button
                onClick={openAddProduct}
                className="flex items-center gap-1.5 bg-brown hover:bg-cocoa text-cream px-4 py-2 text-xs uppercase tracking-wider cursor-pointer rounded transition-colors"
              >
                <Plus className="h-3.5 w-3.5" /> Add Design
              </button>
            </div>

            {loading ? (
              <div className="text-center py-16 text-taupe text-sm">Loading designs…</div>
            ) : filteredProducts.length === 0 ? (
              <div className="text-center py-16 border-2 border-dashed border-gold/30 rounded-md bg-white/50">
                <Package className="h-10 w-10 text-gold/50 mx-auto mb-3" />
                <p className="text-sm text-taupe">No designs match your current filter.</p>
                <button
                  onClick={openAddProduct}
                  className="mt-3 text-xs text-brown underline cursor-pointer"
                >
                  Add a new design
                </button>
              </div>
            ) : (
              <div className="bg-white border border-gold/25 rounded-md overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-gold/20 bg-cream/60">
                      <th className="text-left px-4 py-3 text-[10px] uppercase tracking-wider text-taupe font-medium">
                        Photos
                      </th>
                      <th className="text-left px-4 py-3 text-[10px] uppercase tracking-wider text-taupe font-medium">
                        Design
                      </th>
                      <th className="text-left px-4 py-3 text-[10px] uppercase tracking-wider text-taupe font-medium hidden sm:table-cell">
                        Category
                      </th>
                      <th className="text-left px-4 py-3 text-[10px] uppercase tracking-wider text-taupe font-medium hidden md:table-cell">
                        Price
                      </th>
                      <th className="text-left px-4 py-3 text-[10px] uppercase tracking-wider text-taupe font-medium">
                        Visibility
                      </th>
                      <th className="text-right px-4 py-3 text-[10px] uppercase tracking-wider text-taupe font-medium">
                        Actions
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gold/10">
                    {filteredProducts.map((p) => {
                      const photoCount = Array.from(
                        new Set([p.image, ...(p.images || []), ...(p.gallery || [])].filter(Boolean)),
                      ).filter((u) => u !== fallbackImage).length;

                      return (
                        <tr key={p.id} className="hover:bg-cream/40 transition-colors">
                          <td className="px-4 py-3">
                            <div className="relative inline-block">
                              <img
                                src={p.image || fallbackImage}
                                alt={p.name}
                                className="h-12 w-12 object-cover rounded border border-gold/25"
                              />
                              {photoCount > 1 && (
                                <span className="absolute -bottom-1 -right-1 bg-brown text-cream text-[9px] px-1 rounded">
                                  {photoCount}
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="px-4 py-3">
                            <div className="font-medium text-sm">{p.name}</div>
                            <div className="flex items-center gap-2 mt-0.5">
                              {p.collection && (
                                <span className="text-[11px] text-taupe">{p.collection}</span>
                              )}
                              {p.featured && (
                                <span className="inline-flex items-center gap-0.5 text-[10px] text-gold font-medium">
                                  <Star className="h-2.5 w-2.5 fill-current" /> Featured
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="px-4 py-3 text-xs text-taupe hidden sm:table-cell">
                            <div>{p.categoryName || p.category || "Uncategorized"}</div>
                            {p.parentCategoryName && (
                              <div className="text-[10px] text-taupe/70">{p.parentCategoryName}</div>
                            )}
                          </td>
                          <td className="px-4 py-3 text-xs font-medium hidden md:table-cell">
                            ₹{p.price.toLocaleString("en-IN")}
                          </td>
                          <td className="px-4 py-3">
                            <button
                              onClick={() => void toggleProduct(p.id)}
                              className={`inline-flex items-center gap-1 text-[10px] px-2.5 py-1 rounded-full cursor-pointer transition-colors ${
                                p.active
                                  ? "bg-green-100 text-green-800 hover:bg-green-200"
                                  : "bg-gray-100 text-gray-600 hover:bg-gray-200"
                              }`}
                            >
                              {p.active ? <Eye className="h-3 w-3" /> : <EyeOff className="h-3 w-3" />}
                              {p.active ? "Live" : "Hidden"}
                            </button>
                          </td>
                          <td className="px-4 py-3">
                            <div className="flex items-center justify-end gap-1">
                              <button
                                onClick={() => openEditProduct(p)}
                                title="Edit design & photos"
                                className="p-1.5 text-taupe hover:text-brown hover:bg-cream rounded cursor-pointer transition-colors"
                              >
                                <Edit3 className="h-3.5 w-3.5" />
                              </button>
                              <button
                                onClick={() => void duplicateProduct(p.id)}
                                title="Duplicate design"
                                className="p-1.5 text-taupe hover:text-brown hover:bg-cream rounded cursor-pointer transition-colors"
                              >
                                <Copy className="h-3.5 w-3.5" />
                              </button>
                              <button
                                onClick={() =>
                                  setConfirmDelete({ kind: "product", id: p.id, name: p.name })
                                }
                                title="Delete design"
                                className="p-1.5 text-taupe hover:text-red-600 hover:bg-red-50 rounded cursor-pointer transition-colors"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                <div className="px-4 py-2.5 border-t border-gold/15 text-xs text-taupe flex items-center justify-between">
                  <span>
                    Showing {filteredProducts.length} of {activeProducts.length} designs
                  </span>
                </div>
              </div>
            )}
          </div>
        )}

        {/* ===== TAB 2: CATEGORIES ===== */}
        {activeTab === "categories" && (
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-3">
              <p className="text-xs text-taupe">
                Main sections of your website (e.g. Digital Invitations, Stationery, Physical Cards, Video Invitations).
              </p>
              <button
                onClick={openAddCategory}
                className="flex items-center gap-1.5 bg-brown hover:bg-cocoa text-cream px-4 py-2 text-xs uppercase tracking-wider cursor-pointer rounded transition-colors shrink-0"
              >
                <FolderPlus className="h-3.5 w-3.5" /> Add Category
              </button>
            </div>

            {loading ? (
              <div className="text-center py-16 text-taupe text-sm">Loading…</div>
            ) : rootCategories.length === 0 ? (
              <div className="text-center py-16 border-2 border-dashed border-gold/30 rounded-md bg-white/50">
                <FolderOpen className="h-10 w-10 text-gold/50 mx-auto mb-3" />
                <p className="text-sm text-taupe">No categories yet.</p>
                <button
                  onClick={openAddCategory}
                  className="mt-3 text-xs text-brown underline cursor-pointer"
                >
                  Create your first category
                </button>
              </div>
            ) : (
              <div className="bg-white border border-gold/25 rounded-md overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-gold/20 bg-cream/60">
                      <th className="text-left px-4 py-3 text-[10px] uppercase tracking-wider text-taupe font-medium">
                        Photo
                      </th>
                      <th className="text-left px-4 py-3 text-[10px] uppercase tracking-wider text-taupe font-medium">
                        Category Name
                      </th>
                      <th className="text-left px-4 py-3 text-[10px] uppercase tracking-wider text-taupe font-medium hidden sm:table-cell">
                        Description
                      </th>
                      <th className="text-left px-4 py-3 text-[10px] uppercase tracking-wider text-taupe font-medium">
                        Visibility
                      </th>
                      <th className="text-right px-4 py-3 text-[10px] uppercase tracking-wider text-taupe font-medium">
                        Actions
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gold/10">
                    {rootCategories.map((c) => {
                      const subsCount = subcategories.filter((s) => s.parentId === c.id).length;
                      const designsCount = countForCategory(c.id);
                      return (
                        <tr key={c.id} className="hover:bg-cream/40 transition-colors">
                          <td className="px-4 py-3">
                            {c.image && c.image !== fallbackImage ? (
                              <img
                                src={c.image}
                                alt={c.name}
                                className="h-12 w-12 object-cover rounded border border-gold/25"
                              />
                            ) : (
                              <div className="h-12 w-12 rounded border border-gold/25 bg-cream grid place-items-center">
                                <FolderOpen className="h-5 w-5 text-gold/60" />
                              </div>
                            )}
                          </td>
                          <td className="px-4 py-3">
                            <div className="font-medium">{c.name}</div>
                            <div className="text-[11px] text-taupe mt-0.5">
                              {subsCount} {subsCount === 1 ? "subcategory" : "subcategories"} ·{" "}
                              {designsCount} {designsCount === 1 ? "design" : "designs"}
                            </div>
                          </td>
                          <td className="px-4 py-3 text-xs text-taupe hidden sm:table-cell max-w-xs truncate">
                            {c.description || "—"}
                          </td>
                          <td className="px-4 py-3">
                            <button
                              onClick={() => void toggleCategory(c.id)}
                              className={`inline-flex items-center gap-1 text-[10px] px-2.5 py-1 rounded-full cursor-pointer transition-colors ${
                                c.active
                                  ? "bg-green-100 text-green-800 hover:bg-green-200"
                                  : "bg-gray-100 text-gray-600 hover:bg-gray-200"
                              }`}
                            >
                              {c.active ? <Eye className="h-3 w-3" /> : <EyeOff className="h-3 w-3" />}
                              {c.active ? "Live" : "Hidden"}
                            </button>
                          </td>
                          <td className="px-4 py-3">
                            <div className="flex items-center justify-end gap-1">
                              <button
                                onClick={() => openAddSubcategory(c.id)}
                                title="Add subcategory inside this category"
                                className="px-2 py-1 text-[11px] text-brown hover:bg-cream border border-gold/30 rounded cursor-pointer transition-colors hidden md:inline-flex items-center gap-1"
                              >
                                <Plus className="h-3 w-3" /> Subcategory
                              </button>
                              <button
                                onClick={() => openEditCategory(c)}
                                title="Edit category"
                                className="p-1.5 text-taupe hover:text-brown hover:bg-cream rounded cursor-pointer transition-colors"
                              >
                                <Edit3 className="h-3.5 w-3.5" />
                              </button>
                              <button
                                onClick={() =>
                                  setConfirmDelete({
                                    kind: "category",
                                    id: c.id,
                                    name: c.name,
                                    extraMessage:
                                      subsCount > 0
                                        ? `This will also delete its ${subsCount} subcategories. Existing products will become Uncategorized (not lost).`
                                        : undefined,
                                  })
                                }
                                title="Delete category"
                                className="p-1.5 text-taupe hover:text-red-600 hover:bg-red-50 rounded cursor-pointer transition-colors"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* ===== TAB 3: SUBCATEGORIES ===== */}
        {activeTab === "subcategories" && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <select
                value={subFilterParent}
                onChange={(e) => setSubFilterParent(e.target.value)}
                className="border border-gold/30 bg-white px-3 py-2 text-sm outline-none focus:border-brown rounded"
              >
                <option value="all">All parent categories</option>
                {rootCategories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>

              <button
                onClick={() => openAddSubcategory()}
                disabled={rootCategories.length === 0}
                className="flex items-center gap-1.5 bg-brown hover:bg-cocoa text-cream px-4 py-2 text-xs uppercase tracking-wider cursor-pointer rounded transition-colors disabled:opacity-50"
              >
                <Plus className="h-3.5 w-3.5" /> Add Subcategory
              </button>
            </div>

            {loading ? (
              <div className="text-center py-16 text-taupe text-sm">Loading…</div>
            ) : rootCategories.length === 0 ? (
              <div className="text-center py-16 border-2 border-dashed border-gold/30 rounded-md bg-white/50">
                <p className="text-sm text-taupe">Create a category first before adding subcategories.</p>
              </div>
            ) : (
              <div className="space-y-4">
                {rootCategories
                  .filter((p) => subFilterParent === "all" || p.id === subFilterParent)
                  .map((parent) => {
                    const subs = subcategories.filter((s) => s.parentId === parent.id);
                    return (
                      <div key={parent.id} className="bg-white border border-gold/25 rounded-md overflow-hidden">
                        <div className="px-4 py-3 bg-cream/70 border-b border-gold/20 flex items-center justify-between gap-3">
                          <div className="flex items-center gap-2">
                            <FolderOpen className="h-4 w-4 text-gold" />
                            <span className="font-medium text-sm">{parent.name}</span>
                            <span className="text-xs text-taupe">
                              ({subs.length} {subs.length === 1 ? "subcategory" : "subcategories"})
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => openAddSubcategory(parent.id)}
                            className="inline-flex items-center gap-1 text-xs text-brown hover:underline cursor-pointer"
                          >
                            <Plus className="h-3 w-3" /> Add under {parent.name}
                          </button>
                        </div>
                        {subs.length === 0 ? (
                          <div className="px-4 py-6 text-center text-xs text-taupe">
                            No subcategories under {parent.name} yet.
                          </div>
                        ) : (
                          <table className="w-full text-sm">
                            <tbody className="divide-y divide-gold/10">
                              {subs.map((sub) => {
                                const prodCount = countForSubcategory(sub.id);
                                return (
                                  <tr key={sub.id} className="hover:bg-cream/40 transition-colors">
                                    <td className="px-4 py-3 pl-6 w-16">
                                      {sub.image && sub.image !== fallbackImage ? (
                                        <img
                                          src={sub.image}
                                          alt={sub.name}
                                          className="h-10 w-10 object-cover rounded border border-gold/25"
                                        />
                                      ) : (
                                        <div className="h-10 w-10 rounded border border-gold/25 bg-cream grid place-items-center">
                                          <Tag className="h-4 w-4 text-gold/60" />
                                        </div>
                                      )}
                                    </td>
                                    <td className="px-4 py-3">
                                      <div className="font-medium text-sm">{sub.name}</div>
                                      <div className="text-[11px] text-taupe">
                                        {prodCount} {prodCount === 1 ? "design" : "designs"}
                                      </div>
                                    </td>
                                    <td className="px-4 py-3">
                                      <button
                                        onClick={() => void toggleCategory(sub.id)}
                                        className={`inline-flex items-center gap-1 text-[10px] px-2.5 py-1 rounded-full cursor-pointer transition-colors ${
                                          sub.active
                                            ? "bg-green-100 text-green-800 hover:bg-green-200"
                                            : "bg-gray-100 text-gray-600 hover:bg-gray-200"
                                        }`}
                                      >
                                        {sub.active ? <Eye className="h-3 w-3" /> : <EyeOff className="h-3 w-3" />}
                                        {sub.active ? "Live" : "Hidden"}
                                      </button>
                                    </td>
                                    <td className="px-4 py-3">
                                      <div className="flex items-center justify-end gap-1">
                                        <button
                                          onClick={() => openEditCategory(sub)}
                                          title="Edit subcategory"
                                          className="p-1.5 text-taupe hover:text-brown hover:bg-cream rounded cursor-pointer transition-colors"
                                        >
                                          <Edit3 className="h-3.5 w-3.5" />
                                        </button>
                                        <button
                                          onClick={() =>
                                            setConfirmDelete({
                                              kind: "subcategory",
                                              id: sub.id,
                                              name: sub.name,
                                            })
                                          }
                                          title="Delete subcategory"
                                          className="p-1.5 text-taupe hover:text-red-600 hover:bg-red-50 rounded cursor-pointer transition-colors"
                                        >
                                          <Trash2 className="h-3.5 w-3.5" />
                                        </button>
                                      </div>
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        )}
                      </div>
                    );
                  })}
              </div>
            )}
          </div>
        )}
      </div>

      {/* ===== PRODUCT MODAL ===== */}
      {prodModalOpen && (
        <div className="fixed inset-0 z-40 overflow-y-auto bg-black/60 flex items-start justify-center p-4 py-8">
          <form
            onSubmit={(e) => void saveProduct(e)}
            className="bg-white border border-gold/35 rounded-lg shadow-2xl w-full max-w-2xl"
          >
            <div className="flex items-center justify-between px-6 py-4 border-b border-gold/20">
              <h2 className="text-lg font-medium">
                {prodEditingId ? "Edit Design" : "Add New Design"}
              </h2>
              <button
                type="button"
                onClick={() => setProdModalOpen(false)}
                className="text-taupe hover:text-brown cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="px-6 py-5 space-y-5">
              {/* Multi-photo upload with preview, replace, reorder, delete */}
              <PhotoUploader
                photos={prodPhotos}
                onChange={setProdPhotos}
                maxPhotos={5}
                label="Design Photos (up to 5 — Cover + Gallery Thumbnails)"
                hint="Photo #1 is shown as the main cover. All uploaded photos appear in the interactive clickable gallery on the website."
                folder="shubhmilan/products"
              />

              {/* Name & Collection */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="sm:col-span-2">
                  <label className={labelCls}>Design Name *</label>
                  <input
                    required
                    value={prodForm.name}
                    onChange={(e) => setProdForm({ ...prodForm, name: e.target.value })}
                    placeholder="e.g. Royal Lotus Save the Date"
                    className={inputCls}
                  />
                </div>
                <div>
                  <label className={labelCls}>Collection / Style</label>
                  <input
                    value={prodForm.collection}
                    onChange={(e) => setProdForm({ ...prodForm, collection: e.target.value })}
                    placeholder="e.g. Ivory Arch"
                    className={inputCls}
                  />
                </div>
              </div>

              {/* Category + Type + Price */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className={labelCls}>Category / Subcategory</label>
                  <select
                    value={prodForm.categoryId}
                    onChange={(e) => handleProductCategoryChange(e.target.value)}
                    className={inputCls}
                  >
                    <option value="">— Select category —</option>
                    {rootCategories.map((cat) => {
                      const subs = subcategories.filter((s) => s.parentId === cat.id);
                      return (
                        <optgroup key={cat.id} label={cat.name}>
                          {subs.length === 0 ? (
                            <option value={cat.id}>{cat.name}</option>
                          ) : (
                            <>
                              <option value={cat.id}>{cat.name} (General)</option>
                              {subs.map((sub) => (
                                <option key={sub.id} value={sub.id}>
                                  ↳ {sub.name}
                                </option>
                              ))}
                            </>
                          )}
                        </optgroup>
                      );
                    })}
                  </select>
                </div>
                <div>
                  <label className={labelCls}>Section on Website</label>
                  <select
                    value={prodForm.type}
                    onChange={(e) => setProdForm({ ...prodForm, type: e.target.value })}
                    className={inputCls}
                  >
                    <option value="digital">Digital Invitations</option>
                    <option value="stationery">Stationery</option>
                    <option value="video">Video Invitations</option>
                    <option value="cards">Physical Cards</option>
                  </select>
                </div>
                <div>
                  <label className={labelCls}>Price (₹) *</label>
                  <input
                    required
                    type="number"
                    min={0}
                    value={prodForm.price}
                    onChange={(e) => setProdForm({ ...prodForm, price: Number(e.target.value) })}
                    className={inputCls}
                  />
                </div>
              </div>

              {/* Description */}
              <div>
                <label className={labelCls}>Description *</label>
                <textarea
                  required
                  rows={3}
                  value={prodForm.description}
                  onChange={(e) => setProdForm({ ...prodForm, description: e.target.value })}
                  placeholder="Describe this design in 1–2 sentences…"
                  className={inputCls}
                />
              </div>

              {/* Visibility & Featured */}
              <div className="flex flex-wrap gap-6">
                <label className="flex items-center gap-2 text-sm cursor-pointer">
                  <input
                    type="checkbox"
                    checked={prodForm.active}
                    onChange={(e) => setProdForm({ ...prodForm, active: e.target.checked })}
                    className="accent-brown h-4 w-4"
                  />
                  Live on website
                </label>
                <label className="flex items-center gap-2 text-sm cursor-pointer">
                  <input
                    type="checkbox"
                    checked={prodForm.featured}
                    onChange={(e) => setProdForm({ ...prodForm, featured: e.target.checked })}
                    className="accent-brown h-4 w-4"
                  />
                  Mark as Featured
                </label>
              </div>

              {/* Collapsible Advanced Options */}
              <button
                type="button"
                onClick={() => setShowAdvanced(!showAdvanced)}
                className="flex items-center gap-1.5 text-xs text-taupe hover:text-brown cursor-pointer transition-colors"
              >
                {showAdvanced ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                {showAdvanced ? "Hide" : "Show"} extra details (features, specs, delivery, video)
              </button>

              {showAdvanced && (
                <div className="space-y-5 border-t border-gold/20 pt-4">
                  <div>
                    <label className={labelCls}>Feature Bullet Points</label>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {prodForm.details.map((d, i) => (
                        <input
                          key={i}
                          value={d}
                          onChange={(e) => {
                            const details = [...prodForm.details];
                            details[i] = e.target.value;
                            setProdForm({ ...prodForm, details });
                          }}
                          placeholder={`Feature ${i + 1}`}
                          className={inputCls}
                        />
                      ))}
                    </div>
                  </div>

                  <div>
                    <label className={labelCls}>Specifications</label>
                    <div className="space-y-2">
                      {prodForm.specs.map((s, i) => (
                        <div key={i} className="grid grid-cols-2 gap-2">
                          <input
                            value={s.label}
                            onChange={(e) => {
                              const specs = [...prodForm.specs];
                              specs[i] = { ...specs[i]!, label: e.target.value };
                              setProdForm({ ...prodForm, specs });
                            }}
                            placeholder="Label (e.g. Format)"
                            className={inputCls}
                          />
                          <input
                            value={s.value}
                            onChange={(e) => {
                              const specs = [...prodForm.specs];
                              specs[i] = { ...specs[i]!, value: e.target.value };
                              setProdForm({ ...prodForm, specs });
                            }}
                            placeholder="Value (e.g. PDF + JPG)"
                            className={inputCls}
                          />
                        </div>
                      ))}
                      <button
                        type="button"
                        onClick={() =>
                          setProdForm({
                            ...prodForm,
                            specs: [...prodForm.specs, { label: "", value: "" }],
                          })
                        }
                        className="text-xs text-brown underline cursor-pointer"
                      >
                        + Add specification row
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className={labelCls}>Delivery Note</label>
                      <textarea
                        rows={2}
                        value={prodForm.delivery}
                        onChange={(e) => setProdForm({ ...prodForm, delivery: e.target.value })}
                        className={inputCls}
                      />
                    </div>
                    <div>
                      <label className={labelCls}>Customisation Note</label>
                      <textarea
                        rows={2}
                        value={prodForm.customization}
                        onChange={(e) =>
                          setProdForm({ ...prodForm, customization: e.target.value })
                        }
                        className={inputCls}
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <div className="sm:col-span-2">
                      <label className={labelCls}>Video URL (only for Video Invitations)</label>
                      <input
                        type="url"
                        value={prodForm.videoUrl}
                        onChange={(e) => setProdForm({ ...prodForm, videoUrl: e.target.value })}
                        placeholder="https://…"
                        className={inputCls}
                      />
                    </div>
                    <div>
                      <label className={labelCls}>Duration / Order</label>
                      <input
                        value={prodForm.duration}
                        onChange={(e) => setProdForm({ ...prodForm, duration: e.target.value })}
                        placeholder="e.g. 0:30"
                        className={inputCls}
                      />
                    </div>
                  </div>
                </div>
              )}
            </div>

            <div className="px-6 py-4 border-t border-gold/20 flex justify-end gap-3 bg-cream/40 rounded-b-lg">
              <button
                type="button"
                onClick={() => setProdModalOpen(false)}
                className="border border-brown/40 px-5 py-2 text-xs uppercase tracking-widest text-brown hover:bg-cream cursor-pointer rounded transition-colors"
              >
                Cancel
              </button>
              <button
                disabled={saving || prodPhotos.some((i) => i.uploading)}
                className="bg-brown hover:bg-cocoa px-6 py-2 text-xs uppercase tracking-widest text-cream disabled:opacity-60 cursor-pointer rounded transition-colors"
              >
                {saving ? "Saving…" : prodEditingId ? "Save Changes" : "Add Design"}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ===== CATEGORY MODAL ===== */}
      {catModalOpen && (
        <div className="fixed inset-0 z-40 overflow-y-auto bg-black/60 flex items-start justify-center p-4 py-8">
          <form
            onSubmit={(e) => void saveCategory(e)}
            className="bg-white border border-gold/35 rounded-lg shadow-2xl w-full max-w-lg"
          >
            <div className="flex items-center justify-between px-6 py-4 border-b border-gold/20">
              <h2 className="text-lg font-medium">
                {catEditingId ? "Edit Category" : "Add Category"}
              </h2>
              <button
                type="button"
                onClick={() => setCatModalOpen(false)}
                className="text-taupe hover:text-brown cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="px-6 py-5 space-y-4">
              <PhotoUploader
                photos={catPhotos}
                onChange={setCatPhotos}
                maxPhotos={1}
                label="Category Cover Photo (optional)"
                folder="shubhmilan/categories"
              />
              <div>
                <label className={labelCls}>Category Name *</label>
                <input
                  required
                  value={catForm.name}
                  onChange={(e) => setCatForm({ ...catForm, name: e.target.value })}
                  placeholder="e.g. Digital Invitations"
                  className={inputCls}
                />
              </div>
              <div>
                <label className={labelCls}>Description</label>
                <textarea
                  rows={2}
                  value={catForm.description}
                  onChange={(e) => setCatForm({ ...catForm, description: e.target.value })}
                  placeholder="Short description shown on the website"
                  className={inputCls}
                />
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className={labelCls}>Display Order</label>
                  <input
                    type="number"
                    value={catForm.displayOrder}
                    onChange={(e) =>
                      setCatForm({ ...catForm, displayOrder: Number(e.target.value) })
                    }
                    className={inputCls}
                  />
                </div>
                <div className="flex items-end pb-2">
                  <label className="flex items-center gap-2 text-sm cursor-pointer">
                    <input
                      type="checkbox"
                      checked={catForm.active}
                      onChange={(e) => setCatForm({ ...catForm, active: e.target.checked })}
                      className="accent-brown h-4 w-4"
                    />
                    Show on website
                  </label>
                </div>
              </div>
            </div>
            <div className="px-6 py-4 border-t border-gold/20 flex justify-end gap-3 bg-cream/40 rounded-b-lg">
              <button
                type="button"
                onClick={() => setCatModalOpen(false)}
                className="border border-brown/40 px-5 py-2 text-xs uppercase tracking-widest text-brown hover:bg-cream cursor-pointer rounded transition-colors"
              >
                Cancel
              </button>
              <button
                disabled={saving || catPhotos.some((i) => i.uploading)}
                className="bg-brown hover:bg-cocoa px-6 py-2 text-xs uppercase tracking-widest text-cream disabled:opacity-60 cursor-pointer rounded transition-colors"
              >
                {saving ? "Saving…" : catEditingId ? "Save Changes" : "Create Category"}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ===== SUBCATEGORY MODAL ===== */}
      {subModalOpen && (
        <div className="fixed inset-0 z-40 overflow-y-auto bg-black/60 flex items-start justify-center p-4 py-8">
          <form
            onSubmit={(e) => void saveSubcategory(e)}
            className="bg-white border border-gold/35 rounded-lg shadow-2xl w-full max-w-lg"
          >
            <div className="flex items-center justify-between px-6 py-4 border-b border-gold/20">
              <h2 className="text-lg font-medium">
                {subEditingId ? "Edit Subcategory" : "Add Subcategory"}
              </h2>
              <button
                type="button"
                onClick={() => setSubModalOpen(false)}
                className="text-taupe hover:text-brown cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="px-6 py-5 space-y-4">
              <PhotoUploader
                photos={subPhotos}
                onChange={setSubPhotos}
                maxPhotos={1}
                label="Subcategory Cover Photo (optional)"
                folder="shubhmilan/categories"
              />
              <div>
                <label className={labelCls}>Subcategory Name *</label>
                <input
                  required
                  value={subForm.name}
                  onChange={(e) => setSubForm({ ...subForm, name: e.target.value })}
                  placeholder="e.g. Save the Date"
                  className={inputCls}
                />
              </div>
              <div>
                <label className={labelCls}>Parent Category *</label>
                <select
                  required
                  value={subForm.parentId}
                  onChange={(e) => setSubForm({ ...subForm, parentId: e.target.value })}
                  className={inputCls}
                >
                  <option value="">— Select parent category —</option>
                  {rootCategories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className={labelCls}>Description</label>
                <textarea
                  rows={2}
                  value={subForm.description}
                  onChange={(e) => setSubForm({ ...subForm, description: e.target.value })}
                  placeholder="Short description shown on the category page"
                  className={inputCls}
                />
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className={labelCls}>Display Order</label>
                  <input
                    type="number"
                    value={subForm.displayOrder}
                    onChange={(e) =>
                      setSubForm({ ...subForm, displayOrder: Number(e.target.value) })
                    }
                    className={inputCls}
                  />
                </div>
                <div className="flex items-end pb-2">
                  <label className="flex items-center gap-2 text-sm cursor-pointer">
                    <input
                      type="checkbox"
                      checked={subForm.active}
                      onChange={(e) => setSubForm({ ...subForm, active: e.target.checked })}
                      className="accent-brown h-4 w-4"
                    />
                    Show on website
                  </label>
                </div>
              </div>
            </div>
            <div className="px-6 py-4 border-t border-gold/20 flex justify-end gap-3 bg-cream/40 rounded-b-lg">
              <button
                type="button"
                onClick={() => setSubModalOpen(false)}
                className="border border-brown/40 px-5 py-2 text-xs uppercase tracking-widest text-brown hover:bg-cream cursor-pointer rounded transition-colors"
              >
                Cancel
              </button>
              <button
                disabled={saving || subPhotos.some((i) => i.uploading)}
                className="bg-brown hover:bg-cocoa px-6 py-2 text-xs uppercase tracking-widest text-cream disabled:opacity-60 cursor-pointer rounded transition-colors"
              >
                {saving ? "Saving…" : subEditingId ? "Save Changes" : "Create Subcategory"}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ===== CONFIRM DELETE ===== */}
      {confirmDelete && (
        <ConfirmDialog
          title={`Delete ${confirmDelete.kind}?`}
          message={
            confirmDelete.extraMessage
              ? `Are you sure you want to permanently delete "${confirmDelete.name}"? ${confirmDelete.extraMessage}`
              : `Are you sure you want to permanently delete "${confirmDelete.name}"? This cannot be undone.`
          }
          onConfirm={() => void executeDelete()}
          onCancel={() => setConfirmDelete(null)}
          busy={saving}
        />
      )}
    </main>
  );
}

/* ------------------------------------------------------------------ */
/* LOGIN SCREEN                                                        */
/* ------------------------------------------------------------------ */

function AdminLogin({ onSignedIn }: { onSignedIn: (username: string) => void }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [showPw, setShowPw] = useState(false);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setSubmitting(true);
    setError("");
    try {
      const session = await loginAdmin({ data: { username, password } });
      onSignedIn(session.username);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="grid min-h-screen place-items-center bg-[#F9F6F0] px-5 py-10 text-brown">
      <form
        onSubmit={(e) => void submit(e)}
        className="w-full max-w-sm border border-gold/35 bg-white p-8 shadow-lg rounded-lg"
      >
        <div className="mx-auto grid h-12 w-12 place-items-center rounded-full border border-gold/55 text-gold mb-5">
          <LockKeyhole className="h-5 w-5" />
        </div>
        <p className="text-gold text-center text-[0.6rem] tracking-[0.3em] uppercase mb-1">
          The Shubhmilan
        </p>
        <h1 className="text-center text-3xl mb-1">Admin Sign In</h1>
        <p className="text-taupe text-center text-xs mb-6">
          Manage your designs, photos, categories and prices.
        </p>

        <div className="space-y-4">
          <div>
            <label className={labelCls}>Username</label>
            <input
              autoComplete="username"
              required
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              className={inputCls}
            />
          </div>
          <div>
            <label className={labelCls}>Password</label>
            <div className="relative">
              <input
                autoComplete="current-password"
                required
                type={showPw ? "text" : "password"}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className={`${inputCls} pr-10`}
              />
              <button
                type="button"
                onClick={() => setShowPw(!showPw)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-taupe hover:text-brown cursor-pointer"
              >
                {showPw ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>
        </div>

        {error && (
          <p className="mt-4 border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 rounded">
            {error}
          </p>
        )}

        <button
          disabled={submitting}
          className="mt-6 w-full flex items-center justify-center gap-2 bg-brown hover:bg-cocoa px-5 py-3 text-xs tracking-[0.2em] uppercase text-cream disabled:opacity-65 cursor-pointer rounded transition-colors"
        >
          <LogIn className="h-4 w-4" /> {submitting ? "Signing in…" : "Sign in"}
        </button>
      </form>
    </main>
  );
}

function AdminLoading() {
  return (
    <main className="grid min-h-screen place-items-center bg-[#F9F6F0]">
      <div className="text-center">
        <div className="h-8 w-8 border-2 border-gold border-t-transparent rounded-full animate-spin mx-auto mb-3" />
        <p className="text-xs text-taupe uppercase tracking-widest">Loading…</p>
      </div>
    </main>
  );
}
