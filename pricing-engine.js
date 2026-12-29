/**
 * Blinkit Smart Fee — Single-Source-of-Truth Pricing Engine
 *
 * Designed to eliminate unexpected checkout costs on small baskets while
 * protecting contribution margin through transparent, milestone-based incentives.
 *
 * Acceptance Criteria Guaranteed:
 *  1. Every applicable fee is itemized with clear label & explanation.
 *  2. Exact minimum basket requirement is exposed for every fee benefit.
 *  3. Pure deterministic function recalculates instantaneously on any basket change.
 *  4. Explicit fee savings & product MRP savings calculated for every qualified benefit.
 *  5. Identical calculation object used in Smart Fee Bar, Cart Drawer, Checkout & Receipt
 *     with runtime parity verification (`verifyCheckoutParity`).
 */

(function (root) {
  "use strict";

  const SMART_FEE_CONFIG = {
    currency: "₹",
    tiers: [
      {
        id: "no_small_cart",
        minBasket: 99,
        shortLabel: "No Small Cart Fee",
        benefitLabel: "Small Cart Fee waived",
        feeSaved: 20,
      },
      {
        id: "free_delivery",
        minBasket: 199,
        shortLabel: "FREE Delivery",
        benefitLabel: "FREE Delivery unlocked",
        feeSaved: 25,
      },
      {
        id: "zero_handling",
        minBasket: 399,
        shortLabel: "Zero Handling Fee",
        benefitLabel: "Zero Handling + Priority 10-min delivery",
        feeSaved: 5,
      },
    ],
    fees: {
      smallCart: {
        id: "small_cart",
        label: "Small Cart Fee",
        baseAmount: 20,
        waiveAt: 99,
        reason: "Applies to orders below ₹99 to cover darkstore picking & dispatch on micro-baskets.",
        tip: "Add items worth ₹99 or more to waive this ₹20 fee.",
      },
      delivery: {
        id: "delivery",
        label: "Delivery Fee",
        baseAmount: 25,
        waiveAt: 199,
        reason: "Goes toward 10-minute doorstep delivery by your Blinkit delivery partner.",
        tip: "Orders of ₹199+ qualify for FREE Delivery (save ₹25).",
      },
      handling: {
        id: "handling",
        label: "Handling Charge",
        baseAmount: 5,
        waiveAt: 399,
        reason: "Covers temperature-controlled darkstore packaging & hygienic handling.",
        tip: "Orders of ₹399+ waive the ₹5 Handling Charge too.",
      },
      surge: {
        id: "surge",
        label: "Rain / High-Demand Surge",
        baseAmount: 15,
        waiveAt: null,
        reason: "100% goes to delivery partners during heavy rain or peak demand.",
        tip: "Shown upfront before checkout whenever active in your zone.",
      },
    },
  };

  /**
   * Calculate complete Smart Fee breakdown from cart items.
   * @param {Array<{id:string, name:string, price:number, mrp:number, qty:number}>} items
   * @param {{rainSurgeActive?: boolean}} options
   */
  function calculateSmartFees(items, options) {
    const opts = options || {};
    const rainSurgeActive = Boolean(opts.rainSurgeActive);

    const safeItems = (items || []).filter((it) => it && it.qty > 0);
    const totalUnits = safeItems.reduce((sum, it) => sum + it.qty, 0);
    const mrpTotal = safeItems.reduce((sum, it) => sum + Math.round(it.mrp) * it.qty, 0);
    const itemTotal = safeItems.reduce((sum, it) => sum + Math.round(it.price) * it.qty, 0);
    const productSavings = Math.max(0, mrpTotal - itemTotal);

    if (totalUnits === 0) {
      return {
        isEmpty: true,
        totalUnits: 0,
        mrpTotal: 0,
        itemTotal: 0,
        productSavings: 0,
        fees: [],
        totalFees: 0,
        baseFeesPossible: 0,
        feeSavings: 0,
        totalSavings: 0,
        grandTotal: 0,
        unlockedBenefits: [],
        nextTier: SMART_FEE_CONFIG.tiers[0],
        amountToNextTier: SMART_FEE_CONFIG.tiers[0].minBasket,
        progressPercent: 0,
        milestones: SMART_FEE_CONFIG.tiers.map((t) => ({
          ...t,
          unlocked: false,
          remaining: t.minBasket,
        })),
        rainSurgeActive,
        pricingVersion: "smart-fee-v1",
      };
    }

    const cfg = SMART_FEE_CONFIG.fees;

    // 1. Small Cart Fee (< ₹99)
    const smallCartWaived = itemTotal >= cfg.smallCart.waiveAt;
    const smallCartAmount = smallCartWaived ? 0 : cfg.smallCart.baseAmount;

    // 2. Delivery Fee (< ₹199)
    const deliveryWaived = itemTotal >= cfg.delivery.waiveAt;
    const deliveryAmount = deliveryWaived ? 0 : cfg.delivery.baseAmount;

    // 3. Handling Charge (< ₹399)
    const handlingWaived = itemTotal >= cfg.handling.waiveAt;
    const handlingAmount = handlingWaived ? 0 : cfg.handling.baseAmount;

    const fees = [
      {
        id: cfg.delivery.id,
        label: cfg.delivery.label,
        baseAmount: cfg.delivery.baseAmount,
        amount: deliveryAmount,
        waived: deliveryWaived,
        waiveAt: cfg.delivery.waiveAt,
        saved: deliveryWaived ? cfg.delivery.baseAmount : 0,
        reason: cfg.delivery.reason,
        tip: cfg.delivery.tip,
      },
      {
        id: cfg.handling.id,
        label: cfg.handling.label,
        baseAmount: cfg.handling.baseAmount,
        amount: handlingAmount,
        waived: handlingWaived,
        waiveAt: cfg.handling.waiveAt,
        saved: handlingWaived ? cfg.handling.baseAmount : 0,
        reason: cfg.handling.reason,
        tip: cfg.handling.tip,
      },
      {
        id: cfg.smallCart.id,
        label: cfg.smallCart.label,
        baseAmount: cfg.smallCart.baseAmount,
        amount: smallCartAmount,
        waived: smallCartWaived,
        waiveAt: cfg.smallCart.waiveAt,
        saved: smallCartWaived ? cfg.smallCart.baseAmount : 0,
        reason: cfg.smallCart.reason,
        tip: cfg.smallCart.tip,
      },
    ];

    if (rainSurgeActive) {
      fees.push({
        id: cfg.surge.id,
        label: cfg.surge.label,
        baseAmount: cfg.surge.baseAmount,
        amount: cfg.surge.baseAmount,
        waived: false,
        waiveAt: null,
        saved: 0,
        reason: cfg.surge.reason,
        tip: cfg.surge.tip,
      });
    }

    const totalFees = fees.reduce((sum, f) => sum + f.amount, 0);
    const feeSavings = fees.reduce((sum, f) => sum + f.saved, 0);
    const baseFeesPossible = fees.reduce((sum, f) => sum + f.baseAmount, 0);
    const totalSavings = productSavings + feeSavings;
    const grandTotal = itemTotal + totalFees;

    const milestones = SMART_FEE_CONFIG.tiers.map((tier) => ({
      ...tier,
      unlocked: itemTotal >= tier.minBasket,
      remaining: Math.max(0, tier.minBasket - itemTotal),
    }));

    const unlockedBenefits = milestones.filter((m) => m.unlocked);
    const nextTier = milestones.find((m) => !m.unlocked) || null;
    const amountToNextTier = nextTier ? nextTier.remaining : 0;

    // Progress bar scales cleanly across the 3 milestones (0 -> 99 -> 199 -> 399)
    let progressPercent = 100;
    if (itemTotal < 99) {
      progressPercent = Math.round((itemTotal / 99) * 33);
    } else if (itemTotal < 199) {
      progressPercent = 33 + Math.round(((itemTotal - 99) / 100) * 34);
    } else if (itemTotal < 399) {
      progressPercent = 67 + Math.round(((itemTotal - 199) / 200) * 33);
    }

    return {
      isEmpty: false,
      totalUnits,
      mrpTotal,
      itemTotal,
      productSavings,
      fees,
      totalFees,
      baseFeesPossible,
      feeSavings,
      totalSavings,
      grandTotal,
      unlockedBenefits,
      nextTier,
      amountToNextTier,
      progressPercent: Math.min(100, Math.max(0, progressPercent)),
      milestones,
      rainSurgeActive,
      pricingVersion: "smart-fee-v1",
    };
  }

  /**
   * Recommends smart low-cost add-ons that help the customer cross the next fee threshold.
   */
  function getSmartAddOnSuggestions(products, cartMap, breakdown) {
    if (!breakdown || breakdown.isEmpty || !breakdown.nextTier) return [];
    const gap = breakdown.amountToNextTier;
    const candidates = (products || []).filter((p) => {
      const inCart = cartMap && cartMap[p.id];
      return !inCart && p.price <= Math.max(gap + 45, 99);
    });

    // Prioritize items whose price is >= gap (one-tap unlock!) and closest to gap
    candidates.sort((a, b) => {
      const aUnlocks = a.price >= gap ? 0 : 1;
      const bUnlocks = b.price >= gap ? 0 : 1;
      if (aUnlocks !== bUnlocks) return aUnlocks - bUnlocks;
      return Math.abs(a.price - gap) - Math.abs(b.price - gap);
    });

    return candidates.slice(0, 4).map((p) => ({
      ...p,
      unlocksNextTier: p.price >= gap,
    }));
  }

  /**
   * Acceptance Criterion 5: Guarantees displayed checkout amount === final payable amount.
   */
  function verifyCheckoutParity(displayedBreakdown, finalCheckoutPayload) {
    if (!displayedBreakdown || !finalCheckoutPayload) {
      return { matched: false, discrepancy: null };
    }
    const discrepancy = Math.abs(displayedBreakdown.grandTotal - finalCheckoutPayload.grandTotal);
    const feeMatch = displayedBreakdown.totalFees === finalCheckoutPayload.totalFees;
    const itemMatch = displayedBreakdown.itemTotal === finalCheckoutPayload.itemTotal;
    return {
      matched: discrepancy === 0 && feeMatch && itemMatch,
      discrepancy,
      displayedGrandTotal: displayedBreakdown.grandTotal,
      finalGrandTotal: finalCheckoutPayload.grandTotal,
    };
  }

  const api = {
    SMART_FEE_CONFIG,
    calculateSmartFees,
    getSmartAddOnSuggestions,
    verifyCheckoutParity,
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  } else {
    root.BlinkitSmartFee = api;
  }
})(typeof window !== "undefined" ? window : globalThis);
