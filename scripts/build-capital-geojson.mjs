// 수도권(서울+경기) 통합 지도 GeoJSON 생성.
// - 서울: public/data/seoul-districts.geo.json (구 단위, 깔끔)
// - 경기: 전국 간소화본(kostat 2013)에서 코드 31 추출, 큰 시의 구를 시 단위로 병합
//         (예: 용인시수지구/기흥구/처인구 → 경기 용인시 하나의 MultiPolygon)
// 결과: public/data/capital-region.geo.json (feature.properties.key = "서울 관악구"/"경기 용인시", label = 짧은 이름)
// 좌표계는 둘 다 WGS84 lng/lat라 그대로 합쳐도 실제 위치가 맞는다.
// 사용: node scripts/build-capital-geojson.mjs
import { readFileSync, writeFileSync } from "node:fs";

const NATION = "/tmp/kr2013.json";
const SEOUL = "public/data/seoul-districts.geo.json";

const nation = JSON.parse(readFileSync(NATION, "utf8"));
const seoul = JSON.parse(readFileSync(SEOUL, "utf8"));

// 한 feature를 폴리곤 배열(=MultiPolygon 좌표)로 변환
const toPolys = (geom) =>
  geom.type === "Polygon" ? [geom.coordinates] : geom.coordinates; // MultiPolygon

const features = [];

// 서울 25구
for (const f of seoul.features) {
  const name = f.properties.name;
  features.push({
    type: "Feature",
    properties: { key: `서울 ${name}`, label: name },
    geometry: f.geometry,
  });
}

// 경기 (코드 31) — 구를 시로 병합
const parentOf = (name) => {
  const m = /^([가-힣]+?시)([가-힣]+구)$/.exec(name);
  return m ? m[1] : name; // "용인시수지구"→"용인시", "화성시"→"화성시", "양평군"→"양평군"
};
const gyeonggi = new Map(); // parentName → polygons[]
for (const f of nation.features) {
  if (!String(f.properties.code || "").startsWith("31")) continue;
  const parent = parentOf(f.properties.name);
  const arr = gyeonggi.get(parent) || [];
  for (const poly of toPolys(f.geometry)) arr.push(poly);
  gyeonggi.set(parent, arr);
}
for (const [parent, polys] of gyeonggi) {
  features.push({
    type: "Feature",
    properties: { key: `경기 ${parent}`, label: parent },
    geometry: { type: "MultiPolygon", coordinates: polys },
  });
}

const out = { type: "FeatureCollection", features };
writeFileSync("public/data/capital-region.geo.json", JSON.stringify(out));
const sz = Buffer.byteLength(JSON.stringify(out));
console.log(`생성: public/data/capital-region.geo.json`);
console.log(`서울 ${seoul.features.length}구 + 경기 ${gyeonggi.size}시군 = ${features.length} features | ${(sz/1024).toFixed(0)}KB`);
console.log(`경기 시군: ${[...gyeonggi.keys()].join(" ")}`);
