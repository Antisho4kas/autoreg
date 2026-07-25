# Генерирует icon.png для расширения (48x48, оранжевый квадрат с "A")
# python make_icon.py
import struct, zlib, base64

def make_png(size=48):
    def chunk(name, data):
        c = struct.pack('>I', len(data)) + name + data
        return c + struct.pack('>I', zlib.crc32(c[4:]) & 0xffffffff)

    # RGBA pixels: оранжевый фон #f0a500, белая буква "A" по центру
    pixels = []
    cx, cy = size // 2, size // 2
    for y in range(size):
        row = b'\x00'  # filter type
        for x in range(size):
            # рисуем простую "A" из пикселей
            nx, ny = x - cx, y - cy
            is_letter = (
                (abs(nx) <= 2 and -10 <= ny <= 10) or  # вертикальные стойки
                (abs(nx) <= 10 and -10 <= ny <= -8) or  # верхняя дуга
                (abs(nx) <= 6 and -1 <= ny <= 1)         # перекладина
            )
            if is_letter:
                row += bytes([255, 255, 255, 255])
            else:
                row += bytes([240, 165, 0, 255])  # #f0a500
        pixels.append(row)

    raw = b''.join(pixels)
    compressed = zlib.compress(raw, 9)

    ihdr = struct.pack('>IIBBBBB', size, size, 8, 2, 0, 0, 0)
    # IHDR: color_type=2 (RGB), bit_depth=8 → но используем RGBA color_type=6
    ihdr = struct.pack('>II', size, size) + bytes([8, 6, 0, 0, 0])

    png = (
        b'\x89PNG\r\n\x1a\n' +
        chunk(b'IHDR', ihdr) +
        chunk(b'IDAT', compressed) +
        chunk(b'IEND', b'')
    )
    with open('icon.png', 'wb') as f:
        f.write(png)
    print('icon.png создан')

make_png()
