import React, { useState, useEffect } from "react";
import { Link } from "react-router-dom";
import api from "../api/axios";
import { Card, CardHeader, CardTitle, Spinner, Badge } from "@laundrygo/ui";

export default function ShopList() {
  const [shops, setShops] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  
  // Default coordinates: Nairobi Ngong Road area (matching seed data)
  const [coords, setCoords] = useState<{ lng: number; lat: number }>({
    lng: 36.7820,
    lat: -1.2921
  });

  useEffect(() => {
    // Attempt browser geolocation, otherwise default is used
    if (navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          setCoords({
            lng: pos.coords.longitude,
            lat: pos.coords.latitude
          });
        },
        () => console.log("Using default Nairobi coordinates")
      );
    }
  }, []);

  useEffect(() => {
    async function fetchShops() {
      setLoading(true);
      try {
        const res = await api.get(`/shops?lng=${coords.lng}&lat=${coords.lat}&maxDistance=100000`);
        if (res.data.success) {
          setShops(res.data.data);
        }
      } catch (err: any) {
        setError(err.response?.data?.message || "Failed to load laundry shops");
      } finally {
        setLoading(false);
      }
    }
    fetchShops();
  }, [coords]);

  const filteredShops = shops.filter(shop => 
    shop.name.toLowerCase().includes(search.toLowerCase()) ||
    shop.address.toLowerCase().includes(search.toLowerCase())
  );

  return (
    <div className="max-w-6xl mx-auto px-4 py-8">
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 mb-8">
        <div>
          <h1 className="text-3xl font-bold text-gray-900 tracking-tight">Laundry Shops</h1>
          <p className="text-gray-500 mt-1">Browse and book cleaning services near you</p>
        </div>
        <div className="w-full md:w-80">
          <input
            type="text"
            placeholder="Search shops or locations..."
            className="w-full px-4 py-2.5 rounded-xl border border-gray-300 focus:outline-none focus:ring-2 focus:ring-brand-500"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
      </div>

      {loading ? (
        <div className="flex justify-center items-center py-20">
          <Spinner size="lg" />
        </div>
      ) : error ? (
        <div className="bg-red-50 text-red-700 p-4 rounded-xl border border-red-100 text-center">
          {error}
        </div>
      ) : filteredShops.length === 0 ? (
        <div className="text-center py-20 text-gray-500">
          No shops found nearby. Make sure the backend database is seeded!
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {filteredShops.map((shop) => (
            <Card key={shop._id} className="hover:-translate-y-1 transform transition-all duration-200">
              <Link to={`/shop/${shop._id}`}>
                <div className="flex justify-between items-start mb-2">
                  <h2 className="text-lg font-bold text-gray-950 truncate pr-2">{shop.name}</h2>
                  <div className="flex items-center gap-1 bg-yellow-50 text-yellow-700 px-2 py-0.5 rounded-lg text-xs font-semibold">
                    <svg className="w-3.5 h-3.5 fill-current" viewBox="0 0 20 20">
                      <path d="M9.049 2.927c.3-.921 1.603-.921 1.902 0l1.07 3.292a1 1 0 00.95.69h3.462c.969 0 1.371 1.24.588 1.81l-2.8 2.034a1 1 0 00-.364 1.118l1.07 3.292c.3.921-.755 1.688-1.54 1.118l-2.8-2.034a1 1 0 00-1.175 0l-2.8 2.034c-.784.57-1.838-.197-1.539-1.118l1.07-3.292a1 1 0 00-.364-1.118L2.98 8.72c-.783-.57-.38-1.81.588-1.81h3.461a1 1 0 00.951-.69l1.07-3.292z" />
                    </svg>
                    <span>{shop.rating ? shop.rating.toFixed(1) : "New"}</span>
                    <span className="text-gray-400 font-normal">({shop.totalReviews || 0})</span>
                  </div>
                </div>
                <p className="text-sm text-gray-500 mb-4 line-clamp-1">{shop.address}</p>

                <div className="border-t border-gray-100 pt-3">
                  <p className="text-xs text-gray-400 font-semibold tracking-wider uppercase mb-2">Services & Pricing</p>
                  <div className="flex flex-wrap gap-1.5 mb-3">
                    {shop.services.map((svc: any, idx: number) => (
                      <Badge key={idx} color="blue">
                        {svc.name}: KES {svc.price}
                      </Badge>
                    ))}
                  </div>
                  <div className="flex justify-between items-center text-xs text-gray-500 font-medium">
                    <span>🕒 {shop.hours?.open || "08:00"} - {shop.hours?.close || "20:00"}</span>
                    <span className="text-brand-600 font-semibold hover:underline">View details &rarr;</span>
                  </div>
                </div>
              </Link>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
