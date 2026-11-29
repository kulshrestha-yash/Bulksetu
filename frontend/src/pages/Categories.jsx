import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import api from '../api/client';

export default function Categories() {
  const [categories, setCategories] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api
      .get('/products/categories')
      .then((r) => setCategories(r.data.categories || []))
      .finally(() => setLoading(false));
  }, []);

  return (
    <div className="container mt-3">
      <div className="mut mb-2" style={{ fontSize: 12 }}>
        <Link to="/">Home</Link> / <b className="dk">All Categories</b>
      </div>
      <div className="between mb-2">
        <h1 className="dk" style={{ fontSize: 22, fontWeight: 900 }}>
          Browse by Category
        </h1>
        <span className="mut">{categories.length} wholesale departments</span>
      </div>

      {loading ? (
        <div className="panel">Loading categories...</div>
      ) : (
        <div className="grid-3">
          {categories.map((c) => (
            <Link key={c.name} to={`/products?category=${encodeURIComponent(c.name)}`} className="pcard">
              <div className="pcard-thumb" style={{ height: 96 }}>
                <span style={{ fontSize: 18, fontWeight: 900, color: 'var(--navy)' }}>{c.name}</span>
                <span className="cat-tag">Starting from ₹{c.minPrice}</span>
              </div>
              <div className="pcard-body between">
                <span className="mut">{c.count} wholesale products</span>
                <span style={{ color: 'var(--navy)', fontWeight: 700, fontSize: 13 }}>View Products →</span>
              </div>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
