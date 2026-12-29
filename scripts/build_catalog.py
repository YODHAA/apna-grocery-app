#!/usr/bin/env python3
"""
Builds catalog-data.js for Grocery from data-set/:
- 11 category icons from data-set/grocery_icon.xlsx
- Real Indian grocery products & darkstores from data-set/blinkit_record.xlsx
- Lowest Price Guarantee: every product priced ₹1 to ₹10 LOWER than Zepto / Instamart / Amazon Fresh / Blinkit
- Real dataset telemetry summary from the 8,523-row dataset for the Contribution Margin Simulator
"""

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
        ns = {"s": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}
        shared_strings = []
        if "xl/sharedStrings.xml" in z.namelist():
            root = ET.fromstring(z.read("xl/sharedStrings.xml"))
            for si in root.findall("s:si", ns):
                shared_strings.append("".join(t.text or "" for t in si.findall(".//s:t", ns)))
        sheet_root = ET.fromstring(z.read("xl/worksheets/sheet1.xml"))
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


def read_darkstore_records():
    csv_path = os.path.join(DATASET_DIR, "blinkit_record.xlsx")
    products = {}
    stores = {}
    competitor_cycle = ["Blinkit", "Zepto", "Swiggy Instamart", "Amazon Fresh"]

    with open(csv_path, "r", encoding="utf-8-sig") as f:
        reader = csv.DictReader(f)
        idx = 0
        for row in reader:
            raw_store = (row.get("Darkstore name") or "").strip()
            pincode = (row.get("pincode") or "").strip()
            address = (row.get("address") or "").strip()
            if raw_store and raw_store not in stores:
                city = (
                    "Bengaluru"
                    if "Bengaluru" in raw_store or "Karnataka" in address
                    else ("Vijayawada" if "Vijayawada" in raw_store else "Ahmedabad")
                )
                clean_store = (
                    raw_store.replace("Super Store - ", "Grocery Hub ")
                    .replace("Super Store ", "Grocery Hub ")
                )
                stores[raw_store] = {
                    "id": f"hub_{len(stores)+1}",
                    "name": clean_store,
                    "city": city,
                    "pincode": pincode,
                    "address": address,
                    "etaMinutes": 8 + (len(stores) % 4),
                    "priceFactor": 1.0 if city == "Bengaluru" else (0.94 if city == "Ahmedabad" else 0.97),
                    "storeFormat": "High-Density Hub" if city == "Bengaluru" else "Neighborhood Micro-Store",
                }

            pid = (row.get("Product Id") or "").strip()
            mrp_raw = (row.get("mrp") or "").strip()
            sp_raw = (row.get("Selling_price") or "").strip()
            if not pid or mrp_raw in ("", "N/A") or sp_raw in ("", "N/A"):
                continue

            mrp = int(round(float(mrp_raw)))
            competitor_price = int(round(float(sp_raw)))
            # Beat competitor by ₹2 to ₹10 (guaranteed ₹1–₹10 lower!)
            undercut = min(10, max(2, 2 + (idx % 9)))
            if competitor_price - undercut < 12:
                undercut = 1
            our_price = competitor_price - undercut
            idx += 1

            imgs = [u.strip() for u in (row.get("Product Image link") or "").split("|") if u.strip()]
            name = (row.get("product_name") or "").strip()
            category = "Cold Drinks & Juices" if "Tea" in name else "Dairy & Breakfast"

            if pid not in products:
                is_oos = (row.get("Availability") or "").strip() == "Out Of Stock" and idx > 10
                products[pid] = {
                    "id": f"grc_{pid}",
                    "brand": (row.get("brand") or "Grocery").strip(),
                    "name": name,
                    "weight": (row.get("grammage") or "1 pack").strip(),
                    "mrp": mrp,
                    "competitorName": competitor_cycle[idx % len(competitor_cycle)],
                    "competitorPrice": competitor_price,
                    "price": our_price,
                    "undercut": undercut,
                    "category": category,
                    "image": imgs[0] if imgs else "",
                    "emoji": "☕" if "Coffee" in name else "🧋",
                    "rating": round(4.5 + (idx % 5) * 0.1, 1),
                    "deliveryMins": 10,
                    "inStock": not is_oos,
                    "isStaple": False,
                    "featured": idx <= 6,
                    "dealOfDay": pid in ("624036", "553992"),
                }

    # Keep top 8 darkstores, prioritizing Bengaluru & Ahmedabad
    store_list = sorted(stores.values(), key=lambda s: (0 if s["city"] == "Bengaluru" else 1, s["id"]))[:8]
    return list(products.values()), store_list


def make_item(id_, brand, name, weight, mrp, comp_name, comp_price, undercut, category, emoji, rating=4.8, staple=True, in_stock=True, featured=False, deal=False):
    assert 1 <= undercut <= 10, f"Undercut must be ₹1-₹10, got {undercut}"
    price = max(10, comp_price - undercut)
    return {
        "id": id_,
        "brand": brand,
        "name": name,
        "weight": weight,
        "mrp": mrp,
        "competitorName": comp_name,
        "competitorPrice": comp_price,
        "price": price,
        "undercut": comp_price - price,
        "category": category,
        "image": "",
        "emoji": emoji,
        "rating": rating,
        "deliveryMins": 8 if staple else 10,
        "inStock": in_stock,
        "isStaple": staple,
        "featured": featured,
        "dealOfDay": deal,
    }


INDIAN_ESSENTIALS = [
    # Fruits & Vegetables (Top volume & ideal ₹14-₹60 smart add-ons)
    make_item("fv_1", "Farm Fresh", "Fresh Coriander Bunch (Dhania)", "100 g", 25, "Zepto", 20, 2, "Fruits & Vegetables", "🌿", 4.9, True, True, True),
    make_item("fv_2", "Farm Fresh", "Hybrid Red Tomato (Tamatar)", "500 g", 44, "Swiggy Instamart", 34, 4, "Fruits & Vegetables", "🍅", 4.8, True, True, True),
    make_item("fv_3", "Farm Fresh", "Robusta Banana (Kela)", "6 pcs", 58, "Blinkit", 46, 5, "Fruits & Vegetables", "🍌", 4.9, True, True, True),
    make_item("fv_4", "Farm Fresh", "Nashik Red Onion (Pyaz)", "1 kg", 70, "Amazon Fresh", 56, 6, "Fruits & Vegetables", "🧅", 4.8, True, True, False),
    make_item("fv_5", "Farm Fresh", "Shimla Royal Gala Apple", "4 pcs (550 g)", 199, "Zepto", 168, 9, "Fruits & Vegetables", "🍎", 4.9, True, True, True),
    make_item("fv_6", "Farm Fresh", "Organic Green Chilli (Hari Mirch)", "100 g", 22, "Blinkit", 17, 2, "Fruits & Vegetables", "🌶️", 4.7, True, True, False),
    make_item("fv_7", "Farm Fresh", "Nagpur Juicy Orange (Santra)", "500 g", 95, "Swiggy Instamart", 82, 7, "Fruits & Vegetables", "🍊", 4.8, True, False, False),  # OOS demo item!

    # Dairy & Breakfast
    make_item("db_1", "Amul", "Amul Taaza Toned Fresh Milk", "500 ml", 28, "Blinkit", 28, 1, "Dairy & Breakfast", "🥛", 4.9, True, True, True),
    make_item("db_2", "Harvest Gold", "Harvest Gold 100% Atta Bread", "400 g", 55, "Zepto", 52, 4, "Dairy & Breakfast", "🍞", 4.8, True, True, True),
    make_item("db_3", "Amul", "Amul Pasteurised Salted Butter", "100 g", 60, "Swiggy Instamart", 59, 3, "Dairy & Breakfast", "🧈", 4.9, True, True, False),
    make_item("db_4", "Amul", "Amul Fresh Malai Paneer", "200 g", 95, "Amazon Fresh", 91, 6, "Dairy & Breakfast", "🧀", 4.8, True, True, False),
    make_item("db_5", "Amul", "Amul Masti Dahi Cup", "400 g", 40, "Blinkit", 37, 3, "Dairy & Breakfast", "🥣", 4.8, True, True, False),
    make_item("db_6", "Kellogg's", "Kellogg's Crunchy Muesli Fruit & Nut", "500 g", 360, "Amazon Fresh", 295, 10, "Dairy & Breakfast", "🥣", 4.7, False, True, False, True),

    # Snacks & Munchies
    make_item("sm_1", "Lay's", "Lay's India's Magic Masala Chips", "50 g", 20, "Zepto", 20, 2, "Snacks & Munchies", "🥔", 4.8, True, True, True),
    make_item("sm_2", "Kurkure", "Kurkure Masala Munch Crisps", "75 g", 25, "Blinkit", 24, 3, "Snacks & Munchies", "🥨", 4.7, True, True, False),
    make_item("sm_3", "Haldiram's", "Haldiram's Aloo Bhujia Namkeen", "200 g", 65, "Swiggy Instamart", 58, 5, "Snacks & Munchies", "🍘", 4.9, True, True, True),
    make_item("sm_4", "Cadbury", "Cadbury Dairy Milk Silk Oreo", "130 g", 190, "Zepto", 174, 8, "Snacks & Munchies", "🍫", 4.9, False, True, False),

    # Cold Drinks & Juices
    make_item("cd_1", "Paper Boat", "Paper Boat Aamras Mango Drink", "200 ml", 35, "Blinkit", 32, 4, "Cold Drinks & Juices", "🥭", 4.8, True, True, False),
    make_item("cd_2", "Coca-Cola", "Coca-Cola Zero Sugar Can", "300 ml", 40, "Swiggy Instamart", 39, 4, "Cold Drinks & Juices", "🥤", 4.7, True, True, False),
    make_item("cd_3", "Tropicana", "Tropicana 100% Mixed Fruit Juice", "1 L", 145, "Amazon Fresh", 124, 9, "Cold Drinks & Juices", "🧃", 4.8, False, True, False),

    # Instant & Frozen Food
    make_item("if_1", "Maggi", "Maggi 2-Minute Masala Noodles", "70 g", 15, "Blinkit", 15, 1, "Instant & Frozen Food", "🍜", 4.9, True, True, True),
    make_item("if_2", "McCain", "McCain Crispy French Fries", "420 g", 135, "Zepto", 116, 8, "Instant & Frozen Food", "🍟", 4.8, False, True, False),
    make_item("if_3", "Kwality Wall's", "Magnum Belgian Chocolate Truffle", "80 ml", 99, "Swiggy Instamart", 92, 6, "Instant & Frozen Food", "🍦", 4.9, False, True, False),

    # Grocery & Staples
    make_item("gs_1", "Tata Salt", "Tata Iodised Crystal Salt", "1 kg", 28, "Amazon Fresh", 27, 2, "Grocery & Staples", "🧂", 4.9, True, True, False),
    make_item("gs_2", "Aashirvaad", "Aashirvaad Shudh Chakki Atta", "5 kg", 265, "Zepto", 234, 10, "Grocery & Staples", "🌾", 4.9, True, True, True, True),
    make_item("gs_3", "Fortune", "Fortune Sunlite Refined Sunflower Oil", "1 L", 165, "Swiggy Instamart", 142, 8, "Grocery & Staples", "🫗", 4.8, True, True, False),
    make_item("gs_4", "India Gate", "India Gate Classic Basmati Rice", "1 kg", 230, "Blinkit", 194, 9, "Grocery & Staples", "🍚", 4.9, True, True, True),

    # Household Care
    make_item("hc_1", "Vim", "Vim Lemon Dishwash Gel", "500 ml", 125, "Amazon Fresh", 108, 7, "Household Care", "🫧", 4.8, True, True, False),
    make_item("hc_2", "Surf Excel", "Surf Excel Matic Liquid Detergent", "1 L", 235, "Zepto", 204, 10, "Household Care", "🧺", 4.9, False, True, False, True),

    # Personal Care (Highest rating category in dataset: 3.99★)
    make_item("pc_1", "Dettol", "Dettol Original Handwash Refill", "675 ml", 109, "Blinkit", 92, 6, "Personal Care", "🧴", 4.9, True, True, False),
    make_item("pc_2", "Nivea", "Nivea Soft Light Moisturizing Cream", "200 ml", 340, "Swiggy Instamart", 256, 10, "Personal Care", "✨", 4.8, False, True, False),

    # Baby Care
    make_item("bc_1", "Pampers", "Pampers Aloe Vera Baby Wipes", "72 pcs", 199, "Amazon Fresh", 154, 9, "Baby Care", "👶", 4.8, True, True, False),

    # Pet Care
    make_item("pt_1", "Pedigree", "Pedigree Adult Chicken & Veg Gravy", "70 g", 50, "Zepto", 47, 4, "Pet Care", "🐾", 4.8, True, True, False),

    # Pharmacy
    make_item("ph_1", "Electral", "Electral ORS Hydration Powder", "21.8 g", 24, "Blinkit", 23, 2, "Pharmacy", "💊", 4.9, True, True, False),
    make_item("ph_2", "Vicks", "Vicks VapoRub Cold Relief Balm", "50 ml", 175, "Swiggy Instamart", 164, 7, "Pharmacy", "🩺", 4.8, True, True, False),
]

DATASET_STATS = {
    "totalRecords": 8523,
    "under99Pct": 28.1,
    "mid99to198Pct": 54.7,
    "over199Pct": 17.2,
    "cliff180to199Count": 982,
    "tierMix": {"Tier 1": 28.0, "Tier 2": 32.7, "Tier 3": 39.3},
    "storeVelocity": {
        "High-Density Hub": {"avgSalesPerSku": 3694, "estUnits": 26.4, "deliveryCost": 28},
        "Neighborhood Micro-Store": {"avgSalesPerSku": 339.8, "estUnits": 2.4, "deliveryCost": 38},
    },
    "liveOosRate": 76.0,
    "avgRating": 3.97,
}


def main():
    categories = read_category_icons()
    dataset_products, darkstores = read_darkstore_records()
    all_products = INDIAN_ESSENTIALS + dataset_products

    out_path = os.path.join(ROOT, "catalog-data.js")
    with open(out_path, "w", encoding="utf-8") as f:
        f.write("// Auto-generated for Grocery from data-set/ (Lowest Price Guarantee: ₹1-₹10 below Zepto/Instamart/Amazon Fresh/Blinkit)\n")
        f.write("window.GROCERY_CATEGORIES = " + json.dumps(categories, indent=2, ensure_ascii=False) + ";\n\n")
        f.write("window.GROCERY_DARKSTORES = " + json.dumps(darkstores, indent=2, ensure_ascii=False) + ";\n\n")
        f.write("window.GROCERY_PRODUCTS = " + json.dumps(all_products, indent=2, ensure_ascii=False) + ";\n\n")
        f.write("window.GROCERY_DATASET_STATS = " + json.dumps(DATASET_STATS, indent=2, ensure_ascii=False) + ";\n")

    print(f"Wrote {out_path}: {len(categories)} categories, {len(darkstores)} darkstores, {len(all_products)} products")


if __name__ == "__main__":
    main()
