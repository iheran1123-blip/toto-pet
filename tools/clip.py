#!/usr/bin/env python3
"""toto 透明动作片段：绿幕视频 / 带透明通道的素材 → assets/clips/<名字>.webm，并更新 src/clips.js。

用法（在项目根目录运行）：
  python3 tools/clip.py 绿幕视频.mp4 --name pick            # 绿幕抠像（纯绿 #00FF00 背景）
  python3 tools/clip.py 透明素材.mov --name pick --alpha    # 素材自带透明通道（ProRes 4444 / webm）
  python3 tools/clip.py "assets/walk%d.png" --name walk --alpha --fps 12 --start 1   # 图片序列

常用选项：
  --mask x,y,w,h   抠像前用绿幕色填掉这块区域（比如右下角水印），坐标按原始像素
  --fps N          输出帧率（默认读取视频自带帧率；图片序列必须指定）
  --height N       片段在画布里的高度，默认 440；画布固定 480x480，脚底贴底边
  --no-despill     不去绿边（一般不用改）

依赖都装在项目里的 .tools/ 下（python 包 + ffmpeg），不依赖系统环境。
"""
import argparse
import json
import os
import re
import subprocess
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, '.tools', 'python'))

import numpy as np  # noqa: E402

FFMPEG = os.path.join(ROOT, '.tools', 'bin', 'ffmpeg')
CLIP_DIR = os.path.join(ROOT, 'assets', 'clips')
MANIFEST = os.path.join(ROOT, 'src', 'clips.js')
CANVAS = 480          # 输出画布边长（正方形，偶数）
MARGIN = 6            # 片段顶部留白


def run(args, **kw):
    return subprocess.run(args, check=True, **kw)


def probe(src, start, fps_arg):
    """从 ffmpeg -i 的输出里读宽、高、帧率。"""
    p = subprocess.run([FFMPEG, '-hide_banner', '-i', src], stderr=subprocess.PIPE, text=True)
    m = re.search(r'Video:.*?(\d{2,5})x(\d{2,5})', p.stderr)
    if not m:
        sys.exit('读不出视频尺寸：%s\n%s' % (src, p.stderr[-600:]))
    w, h = int(m.group(1)), int(m.group(2))
    f = re.search(r'([\d.]+) fps', p.stderr)
    fps = float(fps_arg) if fps_arg else (float(f.group(1)) if f else 24.0)
    return w, h, fps


def decode_args(src, start, fps_arg, w, h):
    """解码成原始 RGB(A) 字节的 ffmpeg 命令。"""
    cmd = [FFMPEG, '-v', 'error']
    if '%' in src:
        cmd += ['-framerate', str(fps_arg or 24), '-start_number', str(start)]
    cmd += ['-i', src, '-f', 'rawvideo', '-pix_fmt', 'rgba', '-']
    return cmd, w * h * 4


def key_from_border(rgb):
    """取画面四周一圈像素的中位数当绿幕色，算出它的「绿超出量」。"""
    border = np.concatenate([rgb[0], rgb[-1], rgb[:, 0], rgb[1:-1, -1]])
    k = np.median(border, axis=0) / 255.0
    return k, max(0.12, float(k[1] - max(k[0], k[2])))


def chroma_key(rgba, key, excess, despill, mask):
    rgb = rgba[..., :3].astype(np.float32) / 255.0
    if mask:
        x, y, w, h = mask
        rgb[y:y + h, x:x + w] = key
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    mx = np.maximum(r, b)
    a = np.clip(1.0 - (g - mx) / excess, 0.0, 1.0)
    a[a < 0.04] = 0.0
    a[a > 0.97] = 1.0
    if despill:
        # 半透明边缘：按透明度把绿幕的贡献减掉，再把绿色压到不超过红蓝
        am = (a > 0) & (a < 1)
        safe = np.where(a[..., None] == 0, 1.0, a[..., None])
        edge = np.clip((rgb - (1.0 - a[..., None]) * key) / safe, 0.0, 1.0)
        rgb = np.where((a < 1)[..., None], edge, rgb)
        g = np.minimum(rgb[..., 1], np.maximum(rgb[..., 0], rgb[..., 2]) + 0.02)
        rgb[..., 1] = g
    rgba[..., :3] = (rgb * 255.0 + 0.5).astype(np.uint8)
    rgba[..., 3] = (a * 255.0 + 0.5).astype(np.uint8)


def frames(src, start, fps_arg, w, h, first_only=False):
    cmd, size = decode_args(src, start, fps_arg, w, h)
    proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL if first_only else None)
    try:
        while True:
            buf = proc.stdout.read(size)
            if len(buf) < size:
                break
            yield np.frombuffer(buf, np.uint8).reshape(h, w, 4).copy()
    finally:
        proc.stdout.close()
        proc.wait()


def main():
    ap = argparse.ArgumentParser(description='绿幕视频 → toto 透明动作片段')
    ap.add_argument('input')
    ap.add_argument('--name', required=True, help='片段名 = 姿势名，如 pick / walk / sleep')
    ap.add_argument('--alpha', action='store_true', help='素材已带透明通道，不做抠像')
    ap.add_argument('--mask', default='', help='抠像前填成绿幕色的区域 x,y,w,h')
    ap.add_argument('--fps', type=float, default=0)
    ap.add_argument('--start', type=int, default=1, help='图片序列起始编号')
    ap.add_argument('--height', type=int, default=440)
    ap.add_argument('--no-despill', action='store_true')
    a = ap.parse_args()
    if not os.path.exists(FFMPEG):
        sys.exit('找不到 ffmpeg：%s' % FFMPEG)

    w, h, fps = probe(a.input, a.start, a.fps)
    mask = tuple(int(v) for v in a.mask.split(',')) if a.mask else None
    if mask and len(mask) != 4:
        sys.exit('--mask 需要 x,y,w,h 四个数')

    key = excess = None
    if not a.alpha:
        first = next(frames(a.input, a.start, a.fps, w, h, first_only=True))
        key, excess = key_from_border(first[..., :3])
        print('绿幕色 rgb(%d,%d,%d)，绿超出量 %.2f' % (tuple(int(c * 255) for c in key) + (excess,)))

    # 第一遍：只算所有帧合起来的包围盒，保证整段片段大小和脚底位置不变
    x0, y0, x1, y1, n = w, h, 0, 0, 0
    for f in frames(a.input, a.start, a.fps, w, h):
        if not a.alpha:
            chroma_key(f, key, excess, not a.no_despill, mask)
        ys, xs = np.nonzero(f[..., 3] > 24)
        if len(xs):
            x0, y0 = min(x0, int(xs.min())), min(y0, int(ys.min()))
            x1, y1 = max(x1, int(xs.max()) + 1), max(y1, int(ys.max()) + 1)
        n += 1
    if n == 0 or x1 <= x0:
        sys.exit('没有找到任何不透明像素，检查素材是不是绿幕 / 透明背景')
    x0, y0 = max(0, x0 - 4), max(0, y0 - 4)
    cw = min((x1 - x0 + 8) // 2 * 2, w - x0)   # 留白不超出原画面，宽高取偶数
    ch = min((y1 - y0 + 8) // 2 * 2, h - y0)
    cw -= cw % 2; ch -= ch % 2
    print('%d 帧 %dx%d，主体区域 %dx%d' % (n, w, h, cw, ch))

    os.makedirs(CLIP_DIR, exist_ok=True)
    out = os.path.join(CLIP_DIR, a.name + '.webm')
    # 限制高度，同时保证放大后宽度也不超出画布（横着的动作按宽度算）
    th = min(a.height, CANVAS - MARGIN)
    th = min(th, int((CANVAS - 2 * MARGIN) * ch / cw))
    th -= th % 2
    enc = subprocess.Popen([
        FFMPEG, '-y', '-v', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', '%dx%d' % (cw, ch),
        '-r', '%.3f' % fps, '-i', '-', '-an',
        '-vf', 'scale=-2:%d:flags=lanczos,pad=%d:%d:(ow-iw)/2:oh-ih:color=0x00000000' % (th, CANVAS, CANVAS),
        '-c:v', 'libvpx-vp9', '-pix_fmt', 'yuva420p', '-b:v', '0', '-crf', '28',
        '-auto-alt-ref', '0', '-row-mt', '1', '-deadline', 'good', '-cpu-used', '2', out,
    ], stdin=subprocess.PIPE)
    try:
        for f in frames(a.input, a.start, a.fps, w, h):
            if not a.alpha:
                chroma_key(f, key, excess, not a.no_despill, mask)
            enc.stdin.write(np.ascontiguousarray(f[y0:y0 + ch, x0:x0 + cw]).tobytes())
    finally:
        enc.stdin.close()
        enc.wait()
    if enc.returncode != 0:
        sys.exit('ffmpeg 编码失败')
    print('已生成 %s（%.0f KB）' % (os.path.relpath(out, ROOT), os.path.getsize(out) / 1024))

    names = sorted(f[:-5] for f in os.listdir(CLIP_DIR) if f.endswith('.webm'))
    with open(MANIFEST, 'w', encoding='utf-8') as fp:
        fp.write('// 由 tools/clip.py 自动生成：assets/clips/ 里有哪些透明视频动作。\n')
        fp.write('// 手动改这里的路径也可以，键名 = 姿势名（walk / happy / sleep / pick ...）。\n')
        fp.write('window.TOTO_CLIPS = { clips: {\n')
        for name in names:
            fp.write('  %s: \'../assets/clips/%s.webm\',\n' % (name, name))
        fp.write('} };\n')
    print('动作清单已更新：%s' % (', '.join(names) or '（空）'))


if __name__ == '__main__':
    main()
