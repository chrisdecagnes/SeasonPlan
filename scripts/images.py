#!/usr/bin/env python3
"""Produit les images Homey aux tailles exactes à partir des originaux.

Originaux attendus dans docs/images-source/ (jpg ou png, 1000 px de côté au moins) :
  app.*      image de l'app (maison et jardin au fil des saisons), recadrée au centre en 10:7
  season.*   image du pilote « Saison » (thermomètre sur fond blanc), mise au carré sur fond blanc
  weather.*  image du pilote « Météo » (nuage de pluie sur fond blanc), mise au carré sur fond blanc

Usage : python3 scripts/images.py   (Pillow requis : pip install pillow)
"""
import glob
import os
import sys

from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, 'docs', 'images-source')
APP_SIZES = {'small': (250, 175), 'large': (500, 350), 'xlarge': (1000, 700)}
DRIVER_SIZES = {'small': (75, 75), 'large': (500, 500), 'xlarge': (1000, 1000)}


def source(name):
    found = sorted(glob.glob(os.path.join(SRC, name + '.*')))
    if not found:
        sys.exit(f'Original manquant : docs/images-source/{name}.jpg (ou .png)')
    img = Image.open(found[0])
    if img.mode in ('RGBA', 'LA', 'P'):
        img = img.convert('RGBA')
        bg = Image.new('RGBA', img.size, (255, 255, 255, 255))
        img = Image.alpha_composite(bg, img)
    return img.convert('RGB')


def crop_ratio(img, ratio):
    w, h = img.size
    if w / h > ratio:
        nw = round(h * ratio)
        return img.crop(((w - nw) // 2, 0, (w - nw) // 2 + nw, h))
    nh = round(w / ratio)
    return img.crop((0, (h - nh) // 2, w, (h - nh) // 2 + nh))


def square_on_white(img):
    w, h = img.size
    side = max(w, h)
    out = Image.new('RGB', (side, side), (255, 255, 255))
    out.paste(img, ((side - w) // 2, (side - h) // 2))
    return out


def write(img, sizes, folder):
    for name, size in sizes.items():
        path = os.path.join(ROOT, folder, f'{name}.png')
        img.resize(size, Image.LANCZOS).save(path)
        print(path, size)


write(crop_ratio(source('app'), 10 / 7), APP_SIZES, 'assets/images')
write(square_on_white(source('season')), DRIVER_SIZES, 'drivers/season/assets/images')
write(square_on_white(source('weather')), DRIVER_SIZES, 'drivers/weather/assets/images')
