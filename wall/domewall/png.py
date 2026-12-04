"""最小 RGBA PNG 写入器与读取器（仅标准库，支持逐行写入）。

写入器对高图按行压缩，避免为导出再保留一份整墙高度的取样表。
"""
from __future__ import annotations

import struct
import zlib
from dataclasses import dataclass


def _chunk(tag: bytes, payload: bytes) -> bytes:
    return (struct.pack(">I", len(payload)) + tag + payload +
            struct.pack(">I", zlib.crc32(tag + payload) & 0xFFFFFFFF))


class ProgressivePNGWriter:
    def __init__(self, path: str, width: int, height: int,
                 text: dict[str, str] | None = None):
        self.width = width
        self.height = height
        self._comp = zlib.compressobj(level=6)
        self._idat = bytearray()
        self._fh = open(path, "wb")
        sig = b"\x89PNG\r\n\x1a\n"
        ihdr = struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0)  # RGBA8
        self._fh.write(sig)
        self._fh.write(_chunk(b"IHDR", ihdr))
        for key, value in (text or {}).items():
            payload = key.encode() + b"\x00" + value.encode()
            self._fh.write(_chunk(b"tEXt", payload))
        self._rows = 0

    def write_row(self, rgba: bytes | bytearray) -> None:
        if len(rgba) != self.width * 4:
            raise ValueError("行宽与 PNG 尺寸不符")
        # 压缩数据先留在内存，close 时作为唯一 IDAT 块写出；
        # 这里仍逐行喂给压缩器，不缓存未压缩的整图。
        self._idat += self._comp.compress(b"\x00" + bytes(rgba))
        self._rows += 1

    def close(self) -> None:
        if self._rows != self.height:
            raise ValueError(f"写入 {self._rows} 行，应为 {self.height} 行")
        self._idat += self._comp.flush()
        self._fh.write(_chunk(b"IDAT", bytes(self._idat)))
        self._fh.write(_chunk(b"IEND", b""))
        self._fh.close()

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        self.close()


def write_tile_png(path: str, rgba: bytes | bytearray, width: int,
                   height: int, text: dict[str, str] | None = None) -> None:
    if len(rgba) != width * height * 4:
        raise ValueError("RGBA 缓冲长度与尺寸不符")
    with ProgressivePNGWriter(path, width, height, text) as png:
        for y in range(height):
            png.write_row(rgba[y * width * 4:(y + 1) * width * 4])


@dataclass
class RasterImage:
    width: int
    height: int
    rgba: bytearray


def read_png(path: str) -> RasterImage:
    """仅支持本工具写出的 8-bit RGBA PNG（无第三方依赖）。"""
    with open(path, "rb") as fh:
        blob = fh.read()
    if blob[:8] != b"\x89PNG\r\n\x1a\n":
        raise ValueError("不是 PNG 文件")
    pos = 8
    width = height = bit = color = None
    idat = bytearray()
    while pos < len(blob):
        (length,) = struct.unpack(">I", blob[pos:pos + 4])
        tag = blob[pos + 4:pos + 8]
        payload = blob[pos + 8:pos + 8 + length]
        pos += 12 + length
        if tag == b"IHDR":
            width, height, bit, color, _, _, _ = struct.unpack(">IIBBBBB", payload)
        elif tag == b"IDAT":
            idat.extend(payload)
        elif tag == b"IEND":
            break
    if bit != 8 or color != 6:
        raise ValueError("仅支持 8-bit RGBA PNG")
    raw = zlib.decompress(bytes(idat))
    stride = width * 4
    out = bytearray(width * height * 4)
    prev = bytearray(stride)
    offset = 0
    for y in range(height):
        filter_type = raw[offset]
        offset += 1
        line = bytearray(raw[offset:offset + stride])
        offset += stride
        if filter_type == 1:  # Sub
            for i in range(stride):
                left = line[i - 4] if i >= 4 else 0
                line[i] = (line[i] + left) & 255
        elif filter_type == 2:  # Up
            for i in range(stride):
                line[i] = (line[i] + prev[i]) & 255
        elif filter_type == 3:  # Average
            for i in range(stride):
                left = line[i - 4] if i >= 4 else 0
                line[i] = (line[i] + ((left + prev[i]) >> 1)) & 255
        elif filter_type == 4:  # Paeth
            for i in range(stride):
                left = line[i - 4] if i >= 4 else 0
                up = prev[i]
                ul = prev[i - 4] if i >= 4 else 0
                p = left + up - ul
                pa, pb, pc = abs(p - left), abs(p - up), abs(p - ul)
                pred = left if pa <= pb and pa <= pc else (up if pb <= pc else ul)
                line[i] = (line[i] + pred) & 255
        elif filter_type != 0:
            raise ValueError(f"不支持的 PNG 滤波器 {filter_type}")
        out[y * stride:(y + 1) * stride] = line
        prev = line
    return RasterImage(width, height, out)
