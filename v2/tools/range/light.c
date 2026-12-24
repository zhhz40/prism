// light.c - the yard's light map without Blender: sun with its soft edge, and sky + bounce light, by plain path tracing on
// one core. Written for light.py, which prepares the input and starts it; the maps have the same meaning and units as bake.py's (Cycles).
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <math.h>
#include <stdint.h>
typedef struct { float x, y, z; } v3;
static v3 V(float x, float y, float z) { v3 a = { x, y, z }; return a; }
static v3 add(v3 a, v3 b) { return V(a.x + b.x, a.y + b.y, a.z + b.z); }
static v3 sub(v3 a, v3 b) { return V(a.x - b.x, a.y - b.y, a.z - b.z); }
static v3 mul(v3 a, float k) { return V(a.x * k, a.y * k, a.z * k); }
static float dot(v3 a, v3 b) { return a.x * b.x + a.y * b.y + a.z * b.z; }
static v3 cross(v3 a, v3 b) { return V(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x); }
static v3 norm(v3 a) { return mul(a, 1 / sqrtf(dot(a, a) + 1e-20f)); }
typedef struct { float p[9], uv[6], lm[6], n[3], tint[3]; int32_t mat; } Tri;                    // as light.py packs them
typedef struct { float lo[3], hi[3]; int32_t a, n; } Node;                                       // n > 0: leaf of n triangles from a; else children a, a + 1
static Tri *T; static int nT, nM, W, H; static float *tex; static int32_t cut[32]; static Node *N; static int nN = 1; static int *ix; static float *cen;
static float SUNV[3], SUNC[3], SKYM[128 * 256 * 3]; static uint64_t rs = 88172645463325252ull;
static float rnd(void) { rs ^= rs << 13; rs ^= rs >> 7; rs ^= rs << 17; return (float)((rs >> 40) * (1.0 / 16777216.0)); }
static void grow(Node *q) { for (int k = 0; k < 3; k++) { q->lo[k] = 1e9f; q->hi[k] = -1e9f; } for (int i = 0; i < q->n; i++) { Tri *t = T + ix[q->a + i]; for (int j = 0; j < 9; j++) { int k = j % 3; if (t->p[j] < q->lo[k]) q->lo[k] = t->p[j]; if (t->p[j] > q->hi[k]) q->hi[k] = t->p[j]; } } }
static float area(const float *lo, const float *hi) { float a = hi[0] - lo[0], b = hi[1] - lo[1], c = hi[2] - lo[2]; return a < 0 ? 0 : a * b + b * c + c * a; }
static void split(int id) {                                                                     // binned surface area split
  Node *q = N + id; grow(q); if (q->n <= 3) return; float best = q->n * area(q->lo, q->hi), at = 0; int ax = -1;
  for (int k = 0; k < 3; k++) {
    float c0 = 1e9f, c1 = -1e9f; for (int i = 0; i < q->n; i++) { float c = cen[ix[q->a + i] * 3 + k]; if (c < c0) c0 = c; if (c > c1) c1 = c; } if (c1 - c0 < 1e-5f) continue;
    int cnt[16] = { 0 }; float lo[16][3], hi[16][3]; for (int b = 0; b < 16; b++) for (int m = 0; m < 3; m++) { lo[b][m] = 1e9f; hi[b][m] = -1e9f; }
    for (int i = 0; i < q->n; i++) { int t = ix[q->a + i], b = (int)((cen[t * 3 + k] - c0) / (c1 - c0) * 15.999f); cnt[b]++; for (int j = 0; j < 9; j++) { int m = j % 3; float v = T[t].p[j]; if (v < lo[b][m]) lo[b][m] = v; if (v > hi[b][m]) hi[b][m] = v; } }
    float ra[16], l[3] = { 1e9f, 1e9f, 1e9f }, h[3] = { -1e9f, -1e9f, -1e9f }; int rc[16], c = 0;
    for (int b = 15; b > 0; b--) { for (int m = 0; m < 3; m++) { if (lo[b][m] < l[m]) l[m] = lo[b][m]; if (hi[b][m] > h[m]) h[m] = hi[b][m]; } c += cnt[b]; rc[b] = c; ra[b] = c ? area(l, h) : 0; }
    for (int m = 0; m < 3; m++) { l[m] = 1e9f; h[m] = -1e9f; } c = 0;
    for (int b = 0; b < 15; b++) { for (int m = 0; m < 3; m++) { if (lo[b][m] < l[m]) l[m] = lo[b][m]; if (hi[b][m] > h[m]) h[m] = hi[b][m]; } c += cnt[b]; if (!c || !rc[b + 1]) continue; float s = c * area(l, h) + rc[b + 1] * ra[b + 1]; if (s < best) { best = s; ax = k; at = c0 + (c1 - c0) * (b + 1) / 15.999f; } }
  }
  if (ax < 0) { if (q->n < 12) return; ax = 0; for (int k = 1; k < 3; k++) if (q->hi[k] - q->lo[k] > q->hi[ax] - q->lo[ax]) ax = k; at = 0; for (int i = 0; i < q->n; i++) at += cen[ix[q->a + i] * 3 + ax]; at /= q->n; }
  int i = q->a, j = q->a + q->n - 1; while (i <= j) { if (cen[ix[i] * 3 + ax] < at) i++; else { int t = ix[i]; ix[i] = ix[j]; ix[j] = t; j--; } }
  int nl = i - q->a; if (nl == 0 || nl == q->n) return;
  int l = nN; nN += 2; N[l].a = q->a; N[l].n = nl; N[l + 1].a = i; N[l + 1].n = q->n - nl; q->a = l; q->n = 0; split(l); split(l + 1);
}
static const float *texel(const Tri *t, float u, float v) {
  float w = 1 - u - v, s = t->uv[0] * w + t->uv[2] * u + t->uv[4] * v, r = t->uv[1] * w + t->uv[3] * u + t->uv[5] * v; s -= floorf(s); r -= floorf(r);
  int x = (int)(s * W), y = (int)(r * W); if (x >= W) x = W - 1; if (y >= W) y = W - 1; return tex + ((size_t)t->mat * W * W + (size_t)y * W + x) * 4;
}
/** First thing hit within `far`: triangle index or -1. any = 1 stops at the first one. Leaves are holes where their picture is. */
static int cast(v3 o, v3 d, float far, int any, float *ht, float *hu, float *hv) {
  float inv[3] = { 1 / (fabsf(d.x) < 1e-9f ? 1e-9f : d.x), 1 / (fabsf(d.y) < 1e-9f ? 1e-9f : d.y), 1 / (fabsf(d.z) < 1e-9f ? 1e-9f : d.z) }, O[3] = { o.x, o.y, o.z }; int st[96], sp = 0, hit = -1; st[sp++] = 0;
  while (sp) {
    Node *q = N + st[--sp]; float t0 = 0, t1 = far; for (int k = 0; k < 3; k++) { float a = (q->lo[k] - O[k]) * inv[k], b = (q->hi[k] - O[k]) * inv[k]; if (a > b) { float c = a; a = b; b = c; } if (a > t0) t0 = a; if (b < t1) t1 = b; } if (t0 > t1) continue;
    if (!q->n) { int nearer = (&d.x)[0] * 0 > 1; (void)nearer; st[sp++] = q->a; st[sp++] = q->a + 1; continue; }
    for (int i = 0; i < q->n; i++) {
      Tri *t = T + ix[q->a + i]; v3 a = V(t->p[0], t->p[1], t->p[2]), e1 = sub(V(t->p[3], t->p[4], t->p[5]), a), e2 = sub(V(t->p[6], t->p[7], t->p[8]), a), P = cross(d, e2); float D = dot(e1, P); if (fabsf(D) < 1e-12f) continue;
      float k = 1 / D; v3 s = sub(o, a); float u = dot(s, P) * k; if (u < 0 || u > 1) continue; v3 Q = cross(s, e1); float v = dot(d, Q) * k; if (v < 0 || u + v > 1) continue; float tt = dot(e2, Q) * k; if (tt < 1e-4f || tt >= far) continue;
      if (cut[t->mat] && texel(t, u, v)[3] < rnd()) continue;
      far = tt; hit = ix[q->a + i]; *ht = tt; *hu = u; *hv = v; if (any) return hit;
    }
  }
  return hit;
}
static v3 sunDir(void) {                                                                        // a disc of 0.6 degrees
  v3 s = V(SUNV[0], SUNV[1], SUNV[2]), a = norm(cross(s, V(0, 1, 0))), b = cross(s, a); float r = 0.00524f * sqrtf(rnd()), w = 6.2831853f * rnd(); return norm(add(s, add(mul(a, r * cosf(w)), mul(b, r * sinf(w)))));
}
static v3 around(v3 n) { float r = sqrtf(rnd()), w = 6.2831853f * rnd(); v3 a = norm(fabsf(n.y) < .9f ? cross(n, V(0, 1, 0)) : cross(n, V(1, 0, 0))), b = cross(n, a); return norm(add(mul(n, sqrtf(1 - r * r)), add(mul(a, r * cosf(w)), mul(b, r * sinf(w))))); }
static v3 sky(v3 d) { float az = atan2f(-d.z, d.x), c = -az / 6.2831853f + .5f; c -= floorf(c); int x = (int)(c * 256) & 255, y = (int)(acosf(fmaxf(-1, fminf(1, d.y))) / 3.14159265f * 128); if (y > 127) y = 127; float *p = SKYM + (y * 256 + x) * 3; return V(p[0], p[1], p[2]); }
/** Sky and bounce light arriving at a point, per pi: the mean of what cosine-spread rays bring back. */
static v3 gather(v3 p, v3 n) {
  v3 sum = V(0, 0, 0), thr = V(1, 1, 1);
  for (int b = 0; b < 5; b++) {
    v3 d = around(n), o = add(p, mul(n, 2e-3f)); float t = 0, u = 0, v = 0; int h = cast(o, d, 400, 0, &t, &u, &v); v3 al;
    float tg = d.y < -1e-5f ? -(o.y + .02f) / d.y : 1e9f;
    if (h < 0 && tg > 400) { v3 s = sky(d); sum = add(sum, V(s.x * thr.x, s.y * thr.y, s.z * thr.z)); return sum; }
    if (h < 0 || (tg > 0 && tg < t)) { p = add(o, mul(d, tg)); n = V(0, 1, 0); al = V(.28f, .24f, .18f); }                // the ground outside the walls
    else { Tri *q = T + h; const float *c = texel(q, u, v); p = add(o, mul(d, t)); n = V(q->n[0], q->n[1], q->n[2]); if (dot(n, d) > 0) n = mul(n, -1); al = V(c[0] * q->tint[0], c[1] * q->tint[1], c[2] * q->tint[2]); }
    al.x = fminf(al.x, .95f); al.y = fminf(al.y, .95f); al.z = fminf(al.z, .95f); thr = V(thr.x * al.x, thr.y * al.y, thr.z * al.z);
    v3 s = sunDir(); float k = dot(n, s), a_, b_, c_; if (k > 0 && cast(add(p, mul(n, 2e-3f)), s, 400, 1, &a_, &b_, &c_) < 0) sum = add(sum, V(thr.x * SUNC[0] * k, thr.y * SUNC[1] * k, thr.z * SUNC[2] * k));
  }
  return sum;
}
/** The point of the flat triangle (a, b, c) nearest to p, as barycentric u, v; returns the distance. */
static float nearest(const float *t, float px, float py, float *u, float *v) {
  float ax = t[0], ay = t[1], bx = t[2] - ax, by = t[3] - ay, cx = t[4] - ax, cy = t[5] - ay, D = bx * cy - by * cx, x = px - ax, y = py - ay;
  if (fabsf(D) > 1e-9f) { float a = (x * cy - y * cx) / D, b = (bx * y - by * x) / D; if (a >= 0 && b >= 0 && a + b <= 1) { *u = a; *v = b; return 0; } }
  float best = 1e9f, E[3][4] = { { 0, 0, 1, 0 }, { 1, 0, 0, 1 }, { 0, 1, 0, 0 } };
  for (int i = 0; i < 3; i++) { float x0 = E[i][0] * bx + E[i][1] * cx, y0 = E[i][0] * by + E[i][1] * cy, dx = E[i][2] * bx + E[i][3] * cx - x0, dy = E[i][2] * by + E[i][3] * cy - y0, l = dx * dx + dy * dy, k = l > 0 ? ((x - x0) * dx + (y - y0) * dy) / l : 0; k = fmaxf(0, fminf(1, k)); float q = hypotf(x - x0 - dx * k, y - y0 - dy * k); if (q < best) { best = q; *u = E[i][0] + (E[i][2] - E[i][0]) * k; *v = E[i][1] + (E[i][3] - E[i][1]) * k; } }
  return best;
}
int main(int argc, char **argv) {                                                                // light in out size samples sun|ind
  if (argc < 6) return 2; FILE *f = fopen(argv[1], "rb"); int S = atoi(argv[3]), spp = atoi(argv[4]), sun = argv[5][0] == 's'; int32_t h[4]; if (!f || fread(h, 4, 4, f) != 4) return 3; nT = h[0]; nM = h[1]; W = H = h[2];
  T = malloc(sizeof(Tri) * nT); tex = malloc((size_t)nM * W * W * 16); if (fread(cut, 4, 32, f) != 32 || fread(SUNV, 4, 3, f) != 3 || fread(SUNC, 4, 3, f) != 3 || fread(SKYM, 4, 128 * 256 * 3, f) != 128 * 256 * 3 || fread(T, sizeof(Tri), nT, f) != (size_t)nT || fread(tex, 16, (size_t)nM * W * W, f) != (size_t)nM * W * W) return 4; fclose(f);
  N = malloc(sizeof(Node) * (2 * nT + 2)); ix = malloc(4 * nT); cen = malloc(12 * nT); for (int i = 0; i < nT; i++) { ix[i] = i; for (int k = 0; k < 3; k++) cen[i * 3 + k] = (T[i].p[k] + T[i].p[3 + k] + T[i].p[6 + k]) / 3; } N[0].a = 0; N[0].n = nT; split(0);
  int32_t *own = malloc(4ll * S * S); float *dis = malloc(4ll * S * S), *uv = malloc(8ll * S * S), *out = calloc((size_t)S * S, 16); for (long i = 0; i < (long)S * S; i++) { own[i] = -1; dis[i] = 1.5f; }
  for (int i = 0; i < nT; i++) {                                                                // every texel a triangle covers or touches belongs to the nearest one
    float t[6], x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9; for (int k = 0; k < 6; k++) t[k] = T[i].lm[k] * S; for (int k = 0; k < 3; k++) { x0 = fminf(x0, t[k * 2]); x1 = fmaxf(x1, t[k * 2]); y0 = fminf(y0, t[k * 2 + 1]); y1 = fmaxf(y1, t[k * 2 + 1]); }
    for (int y = (int)fmaxf(0, y0 - 1.5f); y <= (int)fminf(S - 1, y1 + 1.5f); y++) for (int x = (int)fmaxf(0, x0 - 1.5f); x <= (int)fminf(S - 1, x1 + 1.5f); x++) { float u = 0, v = 0, d = nearest(t, x + .5f, y + .5f, &u, &v); long q = (long)y * S + x; if (d < dis[q]) { dis[q] = d; own[q] = i; uv[q * 2] = u; uv[q * 2 + 1] = v; } }
  }
  for (long q = 0; q < (long)S * S; q++) {
    int i = own[q]; if (i < 0) continue; Tri *t = T + i; v3 n = V(t->n[0], t->n[1], t->n[2]), sum = V(0, 0, 0); float tl[6]; for (int k = 0; k < 6; k++) tl[k] = t->lm[k] * S;
    for (int s = 0; s < spp; s++) {
      float u = uv[q * 2], v = uv[q * 2 + 1]; if (spp > 1) nearest(tl, (float)(q % S) + rnd(), (float)(q / S) + rnd(), &u, &v); float in = .001f, w; u = u * (1 - 3 * in) + in; v = v * (1 - 3 * in) + in; w = 1 - u - v;
      v3 p = V(t->p[0] * w + t->p[3] * u + t->p[6] * v, t->p[1] * w + t->p[4] * u + t->p[7] * v, t->p[2] * w + t->p[5] * u + t->p[8] * v);
      if (sun) { v3 d = sunDir(); float k = dot(n, d), a, b, c; if (k > 0 && cast(add(p, mul(n, 2e-3f)), d, 400, 1, &a, &b, &c) < 0) sum = add(sum, V(k * SUNC[0], k * SUNC[1], k * SUNC[2])); } else sum = add(sum, gather(p, n));
    }
    float *o = out + q * 4; o[0] = sum.x / spp; o[1] = sum.y / spp; o[2] = sum.z / spp; o[3] = 1;
  }
  f = fopen(argv[2], "wb"); fwrite(out, 16, (size_t)S * S, f); fclose(f); return 0;
}
