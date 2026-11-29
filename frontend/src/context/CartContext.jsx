import React, { createContext, useContext, useEffect, useState } from 'react';

const CartContext = createContext(null);
const STORAGE_KEY = 'bulksetu_cart_v1';

export function resolveClientSlabPrice(product, qty) {
  const slabs = [...(product.priceSlabs || [])].sort((a, b) => b.minQty - a.minQty);
  for (const s of slabs) {
    const okMin = qty >= s.minQty;
    const okMax = s.maxQty === null || s.maxQty === undefined || qty <= s.maxQty;
    if (okMin && okMax) return s.price;
  }
  return product.basePrice;
}

export function CartProvider({ children }) {
  const [items, setItems] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]');
    } catch {
      return [];
    }
  });

  useEffect(() => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
  }, [items]);

  const addToCart = (product, quantity) => {
    const safeQty = Math.max(product.moq, Number(quantity) || product.moq);
    setItems((prev) => {
      const idx = prev.findIndex((i) => i.product._id === product._id);
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = { product, quantity: next[idx].quantity + safeQty };
        return next;
      }
      return [...prev, { product, quantity: safeQty }];
    });
  };

  const updateQty = (productId, newQty) => {
    setItems((prev) =>
      prev.map((i) =>
        i.product._id === productId
          ? { ...i, quantity: Math.max(i.product.moq, Number(newQty) || i.product.moq) }
          : i
      )
    );
  };

  const removeFromCart = (productId) => {
    setItems((prev) => prev.filter((i) => i.product._id !== productId));
  };

  const clearCart = () => setItems([]);

  return (
    <CartContext.Provider
      value={{ items, addToCart, updateQty, removeFromCart, clearCart, count: items.length }}
    >
      {children}
    </CartContext.Provider>
  );
}

export const useCart = () => useContext(CartContext);
