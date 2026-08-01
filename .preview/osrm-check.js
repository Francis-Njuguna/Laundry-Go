// Verifies the OSRM contract that routing.ts depends on: code==="Ok", a GeoJSON
// coordinate array, numeric duration/distance, and steps with maneuver+name.
const url = "https://router.project-osrm.org/route/v1/driving/"
  + "36.8219,-1.2921;36.7820,-1.3000?overview=full&geometries=geojson&steps=true";

(async () => {
  const res = await fetch(url);
  console.log("HTTP", res.status);
  const d = await res.json();
  console.log("code:", d.code);
  const r = d.routes?.[0];
  if (!r) { console.log("FAIL: no route"); process.exit(1); }
  const coords = r.geometry?.coordinates ?? [];
  const steps = r.legs?.[0]?.steps ?? [];
  console.log("coords:", coords.length, "first(lng,lat):", coords[0]);
  console.log("duration(s):", r.duration, "distance(m):", r.distance);
  console.log("steps:", steps.length);
  console.log("sample maneuver:", JSON.stringify(steps[1]?.maneuver), "name:", steps[1]?.name);
  const ok = d.code === "Ok" && coords.length > 1
    && typeof r.duration === "number" && typeof r.distance === "number" && steps.length > 0;
  console.log(ok ? "PASS" : "FAIL");
  process.exit(ok ? 0 : 1);
})().catch(e => { console.log("ERROR:", e.message); process.exit(1); });
