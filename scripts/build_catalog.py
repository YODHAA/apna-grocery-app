#!/usr/bin/env python3
"""Extracts real Blinkit records & category icons from data-set/ and generates catalog-data.js."""

import csv
import json
import os
import zipfile
import xml.etree.ElementTree as ET

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATASET_DIR = os.path.join(ROOT, "data-set")


def read_category_icons():
    xlsx_path = os.path.join(DATASET_DIR, "grocery_icon.xlsx")
    categories = []
    with zipfile.ZipFile(xlsx_path, "r") as z:
        shared_strings = []
        if "xl/sharedStrings.xml" in z.namelist():
            root = ET.fromstring(z.read("xl/sharedStrings.xml"))
            ns = {"s": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}
            for si in root.findall("s:si", ns):
                texts = [t.text or "" for t in si.findall(".//s:t", ns)]
                shared_strings.append("".join(texts))

        sheet_root = ET.fromstring(z.read("xl/worksheets/sheet1.xml"))
        ns = {"s": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}
        rows = sheet_root.findall(".//s:sheetData/s:row", ns)
        for row in rows[1:]:
            vals = []
            for c in row.findall("s:c", ns):
                t = c.attrib.get("t")
                v = c.find("s:v", ns)
                if v is not None and v.text is not None:
                    vals.append(shared_strings[int(v.text)] if t == "s" else v.text)
                else:
                    vals.append("")
            if len(vals) >= 2 and vals[0]:
                categories.append({"name": vals[0].strip(), "icon": vals[1].strip()})
    return categories


def read_blinkit_records():
    csv_path = os.path.join(DATASET_DIR, "blinkit_record.xlsx")
    products = {}
    stores = {}
    with open(csv_path, "r", encoding="utf-8-sig") as f:
        reader = csv.DictReader(f)
        for row in reader:
            store_name = (row.get("Darkstore name") or "").strip()
            pincode = (row.get("pincode") or "").strip()
            address = (row.get("address") or "").strip()
            if store_name and store_name not in stores:
                city = "Bengaluru" if "Bengaluru" in store_name or "Karnataka" in address else (
                    "Vijayawada" if "Vijayawada" in store_name else "Ahmedabad"
                )
                stores[store_name] = {
                    "id": f"store_{len(stores)+1}",
                    "name": store_name,
                    "city": city,
                    "pincode": pincode,
                    "address": address,
                    "etaMinutes": 8 + (len(stores) % 5),
                }

            pid = (row.get("Product Id") or "").strip()
            mrp_raw = (row.get("mrp") or "").strip()
            sp_raw = (row.get("Selling_price") or "").strip()
            if not pid or mrp_raw in ("", "N/A") or sp_raw in ("", "N/A"):
                continue

            mrp = int(round(float(mrp_raw)))
            price = int(round(float(sp_raw)))
            imgs = [u.strip() for u in (row.get("Product Image link") or "").split("|") if u.strip()]
            name = (row.get("product_name") or "").strip()
            category = "Cold Drinks & Juices" if "Tea" in name else "Dairy & Breakfast"

            if pid not in products:
                products[pid] = {
                    "id": f"blk_{pid}",
                    "brand": (row.get("brand") or "Blinkit").strip(),
                    "name": name,
                    "weight": (row.get("grammage") or "1 pack").strip(),
                    "mrp": mrp,
                    "price": price,
                    "category": category,
                    "image": imgs[0] if imgs else "",
                    "emoji": "☕" if "Coffee" in name else "🧋",
                    "deliveryMins": 10,
                    "source": "blinkit_dataset",
                    "bestseller": price <= 170,
                }
    return list(products.values()), list(stores.values())[:8]


CURATED_ESSENTIALS = [
    # Fruits & Vegetables (great for small-basket & add-on tests)
    {"id": "fv_1", "brand": "Fresh Farm", "name": "Fresh Coriander Bunch (Dhania)", "weight": "100 g", "mrp": 25, "price": 19, "category": "Fruits & Vegetables", "emoji": "🌿", "deliveryMins": 8, "bestseller": True},
    {"id": "fv_2", "brand": "Fresh Farm", "name": "Hybrid Tomato (Tamatar)", "weight": "500 g", "mrp": 42, "price": 32, "category": "Fruits & Vegetables", "emoji": "🍅", "deliveryMins": 8, "bestseller": True},
    {"id": "fv_3", "brand": "Fresh Farm", "name": "Robusta Banana (Kela)", "weight": "6 pcs", "mrp": 55, "price": 44, "category": "Fruits & Vegetables", "emoji": "🍌", "deliveryMins": 8, "bestseller": True},
    {"id": "fv_4", "brand": "Fresh Farm", "name": "Red Onion (Pyaz)", "weight": "1 kg", "mrp": 68, "price": 54, "category": "Fruits & Vegetables", "emoji": "🧅", "deliveryMins": 9},
    {"id": "fv_5", "brand": "Fresh Farm", "name": "Royal Gala Apple", "weight": "4 pcs (550 g)", "mrp": 195, "price": 159, "category": "Fruits & Vegetables", "emoji": "🍎", "deliveryMins": 9},

    # Dairy & Breakfast
    {"id": "db_1", "brand": "Amul", "name": "Amul Taaza Toned Fresh Milk", "weight": "500 ml", "mrp": 28, "price": 27, "category": "Dairy & Breakfast", "emoji": "🥛", "deliveryMins": 8, "bestseller": True},
    {"id": "db_2", "brand": "Harvest Gold", "name": "Harvest Gold 100% Atta Bread", "weight": "400 g", "mrp": 55, "price": 50, "category": "Dairy & Breakfast", "emoji": "🍞", "deliveryMins": 8, "bestseller": True},
    {"id": "db_3", "brand": "Amul", "name": "Amul Salted Butter", "weight": "100 g", "mrp": 60, "price": 58, "category": "Dairy & Breakfast", "emoji": "🧈", "deliveryMins": 8, "bestseller": True},
    {"id": "db_4", "brand": "Amul", "name": "Amul Malai Fresh Paneer", "weight": "200 g", "mrp": 95, "price": 89, "category": "Dairy & Breakfast", "emoji": "🧀", "deliveryMins": 9},
    {"id": "db_5", "brand": "Kellogg's", "name": "Kellogg's Crunchy Muesli Fruit & Nut", "weight": "500 g", "mrp": 360, "price": 289, "category": "Dairy & Breakfast", "emoji": "🥣", "deliveryMins": 10},

    # Snacks & Munchies
    {"id": "sm_1", "brand": "Lay's", "name": "Lay's India's Magic Masala Chips", "weight": "50 g", "mrp": 20, "price": 20, "category": "Snacks & Munchies", "emoji": "🥔", "deliveryMins": 8, "bestseller": True},
    {"id": "sm_2", "brand": "Kurkure", "name": "Kurkure Masala Munch Crisps", "weight": "75 g", "mrp": 25, "price": 23, "category": "Snacks & Munchies", "emoji": "🌶️", "deliveryMins": 8},
    {"id": "sm_3", "brand": "Haldiram's", "name": "Haldiram's Aloo Bhujia Namkeen", "weight": "200 g", "mrp": 65, "price": 56, "category": "Snacks & Munchies", "emoji": "🥨", "deliveryMins": 9, "bestseller": True},
    {"id": "sm_4", "brand": "Cadbury", "name": "Cadbury Dairy Milk Silk Oreo", "weight": "130 g", "mrp": 190, "price": 165, "category": "Snacks & Munchies", "emoji": "🍫", "deliveryMins": 9},

    # Cold Drinks & Juices
    {"id": "cd_1", "brand": "Paper Boat", "name": "Paper Boat Aamras Mango Drink", "weight": "200 ml", "mrp": 35, "price": 30, "category": "Cold Drinks & Juices", "emoji": "🥭", "deliveryMins": 8},
    {"id": "cd_2", "brand": "Coca-Cola", "name": "Coca-Cola Zero Sugar Can", "weight": "300 ml", "mrp": 40, "price": 38, "category": "Cold Drinks & Juices", "emoji": "🥤", "deliveryMins": 8, "bestseller": True},
    {"id": "cd_3", "brand": "Tropicana", "name": "Tropicana 100% Mixed Fruit Juice", "weight": "1 L", "mrp": 145, "price": 119, "category": "Cold Drinks & Juices", "emoji": "🧃", "deliveryMins": 9},

    # Instant & Frozen Food
    {"id": "if_1", "brand": "Maggi", "name": "Maggi 2-Minute Masala Noodles", "weight": "70 g", "mrp": 15, "price": 14, "category": "Instant & Frozen Food", "emoji": "🍜", "deliveryMins": 8, "bestseller": True},
    {"id": "if_2", "brand": "McCain", "name": "McCain French Fries", "weight": "420 g", "mrp": 135, "price": 112, "category": "Instant & Frozen Food", "emoji": "🍟", "deliveryMins": 10},
    {"id": "if_3", "brand": "Kwality Wall's", "name": "Magnum Belgian Chocolate Truffle", "weight": "80 ml", "mrp": 99, "price": 89, "category": "Instant & Frozen Food", "emoji": "🍦", "deliveryMins": 10},

    # Grocery & Staples
    {"id": "gs_1", "brand": "Tata Salt", "name": "Tata Iodised Crystal Salt", "weight": "1 kg", "mrp": 28, "price": 26, "category": "Grocery & Staples", "emoji": "🧂", "deliveryMins": 9},
    {"id": "gs_2", "brand": "Aashirvaad", "name": "Aashirvaad Shudh Chakki Atta", "weight": "5 kg", "mrp": 265, "price": 229, "category": "Grocery & Staples", "emoji": "🌾", "deliveryMins": 11, "bestseller": True},
    {"id": "gs_3", "brand": "Fortune", "name": "Fortune Sunlite Refined Sunflower Oil", "weight": "1 L", "mrp": 165, "price": 138, "category": "Grocery & Staples", "emoji": "🫗", "deliveryMins": 10},
    {"id": "gs_4", "brand": "India Gate", "name": "India Gate Classic Basmati Rice", "weight": "1 kg", "mrp": 230, "price": 189, "category": "Grocery & Staples", "emoji": "🍚", "deliveryMins": 10},

    # Household Care
    {"id": "hc_1", "brand": "Vim", "name": "Vim Lemon Dishwash Gel", "weight": "500 ml", "mrp": 125, "price": 104, "category": "Household Care", "emoji": "🫧", "deliveryMins": 10},
    {"id": "hc_2", "brand": "Surf Excel", "name": "Surf Excel Matic Top Load Liquid", "weight": "1 L", "mrp": 235, "price": 199, "category": "Household Care", "emoji": "🧺", "deliveryMins": 11},

    # Personal Care
    {"id": "pc_1", "brand": "Dettol", "name": "Dettol Original Handwash Refill", "weight": "675 ml", "mrp": 109, "price": 89, "category": "Personal Care", "emoji": "🧴", "deliveryMins": 10},
    {"id": "pc_2", "brand": "Nivea", "name": "Nivea Soft Light Moisturizing Cream", "weight": "200 ml", "mrp": 340, "price": 249, "category": "Personal Care", "emoji": "✨", "deliveryMins": 10},

    # Baby Care
    {"id": "bc_1", "brand": "Pampers", "name": "Pampers Aloe Vera Baby Wipes", "weight": "72 pcs", "mrp": 199, "price": 149, "category": "Baby Care", "emoji": "👶", "deliveryMins": 10},

    # Pet Care
    {"id": "pt_1", "brand": "Pedigree", "name": "Pedigree Adult Chicken & Veg Gravy", "weight": "70 g", "mrp": 50, "price": 45, "category": "Pet Care", "emoji": "🐾", "deliveryMins": 10},

    # Pharmacy
    {"id": "ph_1", "brand": "Electral", "name": "Electral ORS Hydration Powder", "weight": "21.8 g", "mrp": 24, "price": 22, "category": "Pharmacy", "emoji": "💊", "deliveryMins": 8},
    {"id": "ph_2", "brand": "Vicks", "name": "Vicks VapoRub Cold Relief Balm", "weight": "50 ml", "mrp": 175, "price": 159, "category": "Pharmacy", "emoji": "🩺", "deliveryMins": 9},
]


def main():
    categories = read_category_icons()
    dataset_products, darkstores = read_blinkit_records()
    all_products = CURATED_ESSENTIALS + dataset_products

    out_path = os.path.join(ROOT, "catalog-data.js")
    with open(out_path, "w", encoding="utf-8") as f:
        f.write("// Auto-generated from data-set/blinkit_record.xlsx & data-set/grocery_icon.xlsx\n")
        f.write("window.BLINKIT_CATEGORIES = " + json.dumps(categories, indent=2, ensure_ascii=False) + ";\n\n")
        f.write("window.BLINKIT_DARKSTORES = " + json.dumps(darkstores, indent=2, ensure_ascii=False) + ";\n\n")
        f.write("window.BLINKIT_PRODUCTS = " + json.dumps(all_products, indent=2, ensure_ascii=False) + ";\n")

    print(f"Wrote {out_path}: {len(categories)} categories, {len(darkstores)} darkstores, {len(all_products)} products")


if __name__ == "__main__":
    main()
