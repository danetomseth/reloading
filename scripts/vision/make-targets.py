# Synthetic photos of 1" grid targets with known hole positions, for checking
# lib/vision. Needs numpy, opencv-python and pillow:
#   pip install numpy opencv-python pillow
#   python3 scripts/vision/make-targets.py            # writes scripts/vision/out/
#   npx tsx scripts/vision/check-targets.ts           # measures them
import json, math, sys, os
import numpy as np, cv2
from PIL import Image, ImageDraw, ImageFont

OUT = sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(__file__), 'out')
FONT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'assets', 'fonts', 'Barlow-Bold.ttf')
RES = 300            # flat render, px per inch
rng = np.random.default_rng(20261010)

LINE_COLORS = {'black': (35, 35, 38), 'blue': (45, 95, 205), 'green': (40, 140, 80), 'gray': (120, 120, 125)}
BACKERS = {'black': (24, 24, 27), 'dark': (48, 46, 46), 'cardboard': (122, 100, 74)}

def render_flat(paper_w, paper_h, line, heavy, numbers, diamonds, groups, cal, backer):
    W, H = int(paper_w * RES), int(paper_h * RES)
    paper = np.full((H, W, 3), (236, 234, 226), np.float32)
    paper += rng.normal(0, 2.5, (H, W, 1)).astype(np.float32)
    img = Image.fromarray(np.clip(paper, 0, 255).astype(np.uint8))
    d = ImageDraw.Draw(img)
    # aiming diamonds (orange) under the grid
    for (dx, dy) in diamonds:
        cx, cy, s = dx * RES, dy * RES, 0.5 * RES
        d.polygon([(cx, cy - s), (cx + s, cy), (cx, cy + s), (cx - s, cy)], fill=(242, 120, 30))
    arr = np.array(img)
    col = LINE_COLORS[line]
    t1 = max(2, int(round(0.013 * RES)))
    for k in range(0, int(paper_w) + 1):
        th = int(round(0.034 * RES)) if heavy and k % 5 == 0 else t1
        x = int(round(k * RES))
        cv2.line(arr, (x, 0), (x, H - 1), col, th, cv2.LINE_AA)
    for k in range(0, int(paper_h) + 1):
        th = int(round(0.034 * RES)) if heavy and k % 5 == 0 else t1
        y = int(round(k * RES))
        cv2.line(arr, (0, y), (W - 1, y), col, th, cv2.LINE_AA)
    img = Image.fromarray(arr)
    d = ImageDraw.Draw(img)
    if numbers:
        f = ImageFont.truetype(FONT, int(0.22 * RES))
        for k in range(1, int(paper_w)):
            d.text((k * RES + 6, 6), str(k), fill=(30, 30, 30), font=f)
        for k in range(1, int(paper_h)):
            d.text((6, k * RES + 6), str(k), fill=(30, 30, 30), font=f)
    arr = np.array(img).astype(np.float32)
    yy, xx = np.mgrid[0:H, 0:W]
    holes = []
    for g in groups:
        for (hx, hy) in g:
            holes.append((hx, hy))
    bk = np.array(BACKERS[backer], np.float32)
    # wipe rings first, then the holes themselves
    params = []
    for (hx, hy) in holes:
        R = 0.5 * cal * rng.uniform(0.92, 1.0) * RES
        ks = np.arange(2, 7)
        amp = rng.normal(0, 0.018, ks.size)
        ph = rng.uniform(0, 2 * np.pi, ks.size)
        params.append((hx * RES, hy * RES, R, ks, amp, ph, rng.uniform(0.012, 0.03) * RES, rng.uniform(0.35, 0.75)))
    for (cx, cy, R, ks, amp, ph, ring, ra) in params:
        x0, x1 = int(max(0, cx - R - ring - 4)), int(min(W, cx + R + ring + 4))
        y0, y1 = int(max(0, cy - R - ring - 4)), int(min(H, cy + R + ring + 4))
        X, Y = xx[y0:y1, x0:x1] - cx, yy[y0:y1, x0:x1] - cy
        r = np.hypot(X, Y); th = np.arctan2(Y, X)
        rr = R * (1 + sum(a * np.cos(k * th + p) for k, a, p in zip(ks, amp, ph)))
        ringmask = (r >= rr) & (r < rr + ring)
        alpha = ra * (1 - (r - rr) / ring) * ringmask
        alpha *= 0.6 + 0.4 * np.cos(th * 2 + ph[0]) ** 2
        sub = arr[y0:y1, x0:x1]
        sub[:] = sub * (1 - alpha[..., None]) + np.array([72, 70, 68], np.float32) * alpha[..., None]
    for (cx, cy, R, ks, amp, ph, ring, ra) in params:
        x0, x1 = int(max(0, cx - R - 4)), int(min(W, cx + R + 4))
        y0, y1 = int(max(0, cy - R - 4)), int(min(H, cy + R + 4))
        X, Y = xx[y0:y1, x0:x1] - cx, yy[y0:y1, x0:x1] - cy
        r = np.hypot(X, Y); th = np.arctan2(Y, X)
        rr = R * (1 + sum(a * np.cos(k * th + p) for k, a, p in zip(ks, amp, ph)))
        m = np.clip((rr - r) + 0.5, 0, 1)
        tex = bk + rng.normal(0, 5, (y1 - y0, x1 - x0, 1)).astype(np.float32)
        sub = arr[y0:y1, x0:x1]
        sub[:] = sub * (1 - m[..., None]) + tex * m[..., None]
    return np.clip(arr, 0, 255).astype(np.uint8)

def camera(paper_w, paper_h, scale, yaw, pitch, roll, shift, size):
    Wimg, Himg = size
    Z0 = 18.0
    f = scale * Z0
    def rot(a, axis):
        c, s = math.cos(a), math.sin(a)
        if axis == 'x': return np.array([[1, 0, 0], [0, c, -s], [0, s, c]])
        if axis == 'y': return np.array([[c, 0, s], [0, 1, 0], [-s, 0, c]])
        return np.array([[c, -s, 0], [s, c, 0], [0, 0, 1]])
    R = rot(math.radians(pitch), 'x') @ rot(math.radians(roll), 'y') @ rot(math.radians(yaw), 'z')
    K = np.array([[f, 0, Wimg / 2 + shift[0]], [0, f, Himg / 2 + shift[1]], [0, 0, 1]])
    # paper inches (centered) → camera: [r1 r2 t]
    t = np.array([0, 0, Z0])
    Hin = K @ np.column_stack([R[:, 0], R[:, 1], t])
    # flat px → centered inches
    A = np.array([[1 / RES, 0, -paper_w / 2], [0, 1 / RES, -paper_h / 2], [0, 0, 1]])
    return Hin @ A

def project(H, pts):
    p = np.column_stack([pts, np.ones(len(pts))]) @ H.T
    return p[:, :2] / p[:, 2:3]

def stats(pts):
    pts = np.array(pts)
    c = pts.mean(0)
    mr = float(np.mean(np.hypot(*(pts - c).T)))
    es = max(float(np.hypot(*(a - b))) for i, a in enumerate(pts) for b in pts[i + 1:]) if len(pts) > 1 else 0.0
    return es, mr

def background(size, kind):
    W, H = size
    if kind == 'wood':
        base = np.zeros((H, W, 3), np.float32) + np.array([58, 44, 34], np.float32)
        streak = cv2.GaussianBlur(rng.normal(0, 14, (H, 1, 1)).astype(np.float32), (1, 0), 0) if False else rng.normal(0, 10, (H, 1, 1))
        base = base + streak + rng.normal(0, 4, (H, W, 1))
    else:
        base = np.zeros((H, W, 3), np.float32) + np.array([28, 28, 30], np.float32) + rng.normal(0, 3, (H, W, 1))
    return np.clip(base, 0, 255).astype(np.uint8)

def make_case(i, spec):
    pw, ph = spec.get('paper', (8.5, 11))
    groups_true, diamonds = [], []
    for (gx, gy, n, sigma) in spec['groups']:
        pts = [(gx + rng.normal(0, sigma), gy + rng.normal(0, sigma)) for _ in range(n)]
        groups_true.append(pts)
        if spec.get('diamonds'): diamonds.append((gx, gy))
    flat = render_flat(pw, ph, spec['line'], spec.get('heavy', True), spec.get('numbers', True), diamonds,
                       groups_true, spec['cal'], spec['backer'])
    size = spec.get('size', (3000, 2250))
    H = camera(pw, ph, spec['scale'], spec['yaw'], spec['pitch'], spec['roll'], spec.get('shift', (0, 0)), size)
    bg = background(size, spec.get('bg', 'wood'))
    warped = cv2.warpPerspective(flat, H, size, flags=cv2.INTER_AREA if spec['scale'] < RES else cv2.INTER_LINEAR)
    mask = cv2.warpPerspective(np.full(flat.shape[:2], 255, np.uint8), H, size, flags=cv2.INTER_LINEAR)
    m = (mask.astype(np.float32) / 255)[..., None]
    img = warped.astype(np.float32) * m + bg.astype(np.float32) * (1 - m)
    Wi, Hi = size
    yy, xx = np.mgrid[0:Hi, 0:Wi]
    light = spec.get('light', 1.0) * (1 + spec.get('grad', 0.15) * ((xx / Wi) - 0.5) * 2 * spec.get('gdir', 1)) \
            * (1 - 0.18 * (((xx - Wi / 2) / Wi) ** 2 + ((yy - Hi / 2) / Hi) ** 2) * 2)
    img = img * light[..., None]
    if spec.get('warm'): img = img * np.array([1.0, 0.95, 0.82], np.float32)
    img = cv2.GaussianBlur(img, (0, 0), spec.get('blur', 0.9))
    img = img + rng.normal(0, spec.get('noise', 2.5), img.shape)
    img = np.clip(img, 0, 255).astype(np.uint8)
    name = f'case_{i:02d}.jpg'
    cv2.imwrite(os.path.join(OUT, name), cv2.cvtColor(img, cv2.COLOR_RGB2BGR), [cv2.IMWRITE_JPEG_QUALITY, 88])
    gt = []
    for pts in groups_true:
        flat_px = np.array(pts) * RES
        img_px = project(H, flat_px)
        es, mr = stats([(x, -y) for x, y in pts])
        gt.append({'shots': [[x, -y] for x, y in pts], 'es': es, 'mr': mr,
                   'centerPx': img_px.mean(0).tolist(), 'holesPx': img_px.tolist()})
    return {'file': name, 'cal': spec['cal'], 'n': spec['groups'][0][2], 'groups': gt, 'desc': spec['desc']}

specs = []
lines = ['black', 'blue', 'green', 'gray']
cals = [0.224, 0.243, 0.257, 0.264, 0.308]
for k in range(12):
    specs.append(dict(desc=f'single 5-shot, {lines[k % 4]} grid', line=lines[k % 4], cal=cals[k % 5], backer=['black', 'dark'][k % 2],
                      groups=[(4.0 + rng.uniform(-0.6, 0.6), 5.5 + rng.uniform(-1, 1), 5, rng.uniform(0.12, 0.45))],
                      scale=rng.uniform(150, 230), yaw=rng.uniform(-10, 10), pitch=rng.uniform(-8, 8), roll=rng.uniform(-8, 8),
                      diamonds=k % 3 == 0, numbers=k % 4 != 1, heavy=k % 2 == 0, blur=rng.uniform(0.6, 1.4), grad=rng.uniform(0.05, 0.25),
                      gdir=[-1, 1][k % 2], warm=k % 5 == 2, shift=(rng.uniform(-150, 150), rng.uniform(-100, 100))))
for k in range(4):
    specs.append(dict(desc='tight ragged 5-shot', line=lines[k], cal=cals[k + 1], backer='black',
                      groups=[(4.25, 5.5, 5, rng.uniform(0.05, 0.09))], scale=rng.uniform(170, 230), yaw=rng.uniform(-6, 6),
                      pitch=rng.uniform(-5, 5), roll=rng.uniform(-5, 5), diamonds=k % 2 == 0, numbers=True, heavy=True, blur=0.8))
for k in range(3):
    gs = [(2.5 + 3.5 * (j % 2), 2.5 + 3.0 * (j // 2), 5, rng.uniform(0.12, 0.3)) for j in range(4 if k < 2 else 6)]
    specs.append(dict(desc=f'{len(gs)} groups on one target', line=lines[k], cal=0.264, backer='black', groups=gs,
                      scale=rng.uniform(130, 170), yaw=rng.uniform(-6, 6), pitch=rng.uniform(-5, 5), roll=rng.uniform(-5, 5),
                      diamonds=True, numbers=True, heavy=True, blur=1.0))
for k in range(3):
    specs.append(dict(desc='10-shot group', line=lines[(k + 1) % 4], cal=cals[k], backer='dark',
                      groups=[(4.25, 5.5, 10, rng.uniform(0.2, 0.45))], scale=rng.uniform(160, 220), yaw=rng.uniform(-8, 8),
                      pitch=rng.uniform(-6, 6), roll=rng.uniform(-6, 6), numbers=True, heavy=k != 1, blur=1.0))
for k in range(2):
    specs.append(dict(desc='on cardboard backer', line='black', cal=0.308, backer='cardboard',
                      groups=[(4.25, 5.5, 5, rng.uniform(0.15, 0.35))], scale=rng.uniform(160, 200), yaw=rng.uniform(-6, 6),
                      pitch=rng.uniform(-4, 4), roll=rng.uniform(-4, 4), numbers=True, heavy=True, blur=1.0, bg='black'))
for k in range(2):
    specs.append(dict(desc='strong tilt (~18°)', line=lines[k], cal=0.257, backer='black',
                      groups=[(4.25, 5.5, 5, rng.uniform(0.15, 0.35))], scale=rng.uniform(160, 200), yaw=rng.uniform(-6, 6),
                      pitch=[18, -16][k], roll=[6, -10][k], numbers=True, heavy=True, blur=1.0))
os.makedirs(OUT, exist_ok=True)
cases = [make_case(i, s) for i, s in enumerate(specs)]
json.dump(cases, open(os.path.join(OUT, 'truth.json'), 'w'), indent=1)
print(len(cases), 'cases written')
