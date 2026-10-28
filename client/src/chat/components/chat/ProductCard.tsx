import { ShoppingCart, Check, ImageOff } from "lucide-react";
import { useState } from "react";
import { cn } from "@/chat/lib/utils";

interface Product {
  name: string;
  description?: string;
  price: number;
  currency: string;
  category?: string;
  image_url?: string;
}

interface ProductCardProps {
  product: Product;
  primaryColor?: string;
}

const ProductCard = ({ product, primaryColor = "#7c3aed" }: ProductCardProps) => {
  const [imgError, setImgError] = useState(false);
  const [added, setAdded] = useState(false);

  const formattedPrice = new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: product.currency || "USD",
  }).format(product.price);

  const handleAddToCart = () => {
    setAdded(true);
    setTimeout(() => setAdded(false), 2000);
  };

  return (
    <article
      className="group relative flex flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-sm transition-all duration-300 hover:shadow-lg hover:-translate-y-1"
      style={{ "--card-accent": primaryColor } as React.CSSProperties}
    >
      {/* Image */}
      <div className="relative aspect-[4/3] w-full overflow-hidden bg-muted">
        {product.image_url && !imgError ? (
          <img
            src={product.image_url}
            alt={product.name}
            loading="lazy"
            className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
            onError={() => setImgError(true)}
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center">
            <ImageOff className="h-10 w-10 text-muted-foreground/30" />
          </div>
        )}
        {product.category && (
          <span className="absolute left-2.5 top-2.5 rounded-full bg-background/80 px-2.5 py-0.5 text-[11px] font-medium text-foreground backdrop-blur-sm">
            {product.category}
          </span>
        )}
      </div>

      {/* Content */}
      <div className="flex flex-1 flex-col gap-2 p-4">
        <h4 className="line-clamp-2 text-sm font-semibold leading-snug tracking-tight text-foreground">
          {product.name}
        </h4>
        {product.description && (
          <p className="line-clamp-2 text-xs leading-relaxed text-muted-foreground">
            {product.description}
          </p>
        )}
        <div className="mt-auto flex items-center justify-between gap-3 pt-2">
          <span className="text-base font-bold tracking-tight" style={{ color: primaryColor }}>
            {formattedPrice}
          </span>
          <button
            onClick={handleAddToCart}
            disabled={added}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold text-white transition-all duration-200",
              "hover:opacity-90 active:scale-95 disabled:cursor-default"
            )}
            style={{ backgroundColor: added ? "#22c55e" : primaryColor }}
            aria-label={added ? "Added to cart" : `Add ${product.name} to cart`}
          >
            {added ? (
              <>
                <Check className="h-3.5 w-3.5" />
                Added
              </>
            ) : (
              <>
                <ShoppingCart className="h-3.5 w-3.5" />
                Add to Cart
              </>
            )}
          </button>
        </div>
      </div>
    </article>
  );
};

interface ProductCardsProps {
  products: Product[];
  primaryColor?: string;
}

export const ProductCards = ({ products, primaryColor }: ProductCardsProps) => {
  if (!products || products.length === 0) return null;

  return (
    <div
      className={cn(
        "grid gap-3 pt-3",
        products.length === 1
          ? "grid-cols-1 max-w-[280px]"
          : products.length === 2
            ? "grid-cols-2 max-w-[560px]"
            : "grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 max-w-[840px]"
      )}
    >
      {products.slice(0, 6).map((product, i) => (
        <ProductCard key={i} product={product} primaryColor={primaryColor} />
      ))}
    </div>
  );
};

export default ProductCard;
