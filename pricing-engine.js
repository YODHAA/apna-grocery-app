/**
 * Grocery Smart Fee — Single-Source-of-Truth INR Pricing & Margin Engine
 *
 * Implements all 5 Acceptance Criteria + 11 Data-Driven Strategy Pillars:
 *  - 3-Tier INR Smart Fee (₹99 No Small Cart, ₹199 FREE Delivery, ₹399 Zero Handling)
 *  - Upfront Rain / Peak Surge (₹15)
 *  - Lowest Price Guarantee savings vs Zepto / Swiggy Instamart / Amazon Fresh / Blinkit / JioMart / BigBasket / Country Delight (₹1-₹10 lower per SKU)
 *  - "Pay Less by Adding More" Arbitrage detector (₹180-₹199 price cliff)
 *  - Staple-First, Stock-Safe Smart Add-On recommender
 *  - Runtime Checkout Parity Verification (verifyCheckoutParity -> ₹0 diff)
 *  - Store-Format & City-Tier Contribution Margin Simulator (8,523-row dataset model)
 */

(function (root) {
  "use strict";

  const SMART_FEE_CONFIG = {
    currency: "₹",
    razorpayUpiLink: "https://rzp.io/rzp/HiDVZ6Ln",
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
        reason: "Covers darkstore picking & dispatch on micro-baskets below ₹99.",
        tip: "Add items worth ₹99+ to waive this ₹20 fee.",
      },
      delivery: {
        id: "delivery",
        label: "Delivery Fee",
        baseAmount: 25,
        waiveAt: 199,
        reason: "Goes toward 10-minute doorstep delivery by your Namma Grocery partner.",
        tip: "Orders of ₹199+ unlock FREE Delivery (save ₹25).",
      },
      handling: {
        id: "handling",
        label: "Handling Charge",
        baseAmount: 5,
        waiveAt: 399,
        reason: "Covers hygienic cold-chain darkstore packaging.",
        tip: "Orders of ₹399+ waive the ₹5 Handling Charge too.",
      },
      surge: {
        id: "surge",
        label: "Rain / Peak Surge",
        baseAmount: 15,
        waiveAt: null,
        reason: "100% goes to your Namma Grocery delivery partner during rain or peak demand.",
        tip: "Always shown upfront before checkout when active.",
      },
    },
  };

  function formatINR(amount) {
    const num = Math.round(Number(amount) || 0);
    return "₹" + num.toLocaleString("en-IN");
  }

  /**
   * Pure deterministic Smart Fee breakdown.
   */
  function calculateSmartFees(items, options) {
    const opts = options || {};
    const rainSurgeActive = Boolean(opts.rainSurgeActive);

    const safeItems = (items || []).filter((it) => it && it.qty > 0);
    const totalUnits = safeItems.reduce((sum, it) => sum + it.qty, 0);
    const mrpTotal = safeItems.reduce((sum, it) => sum + Math.round(it.mrp) * it.qty, 0);
    const itemTotal = safeItems.reduce((sum, it) => sum + Math.round(it.price) * it.qty, 0);
    const competitorTotal = safeItems.reduce(
      (sum, it) => sum + Math.round(it.competitorPrice || it.price) * it.qty,
      0
    );
    const productSavings = Math.max(0, mrpTotal - itemTotal);
    const competitorSavings = Math.max(0, competitorTotal - itemTotal);

    if (totalUnits === 0) {
      return {
        isEmpty: true,
        totalUnits: 0,
        mrpTotal: 0,
        itemTotal: 0,
        competitorTotal: 0,
        productSavings: 0,
        competitorSavings: 0,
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
        pricingVersion: "grocery-smart-fee-v1",
      };
    }

    const cfg = SMART_FEE_CONFIG.fees;
    const smallCartWaived = itemTotal >= cfg.smallCart.waiveAt;
    const deliveryWaived = itemTotal >= cfg.delivery.waiveAt;
    const handlingWaived = itemTotal >= cfg.handling.waiveAt;

    const fees = [
      {
        id: cfg.delivery.id,
        label: cfg.delivery.label,
        baseAmount: cfg.delivery.baseAmount,
        amount: deliveryWaived ? 0 : cfg.delivery.baseAmount,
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
        amount: handlingWaived ? 0 : cfg.handling.baseAmount,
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
        amount: smallCartWaived ? 0 : cfg.smallCart.baseAmount,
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
      competitorTotal,
      productSavings,
      competitorSavings,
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
      pricingVersion: "grocery-smart-fee-v1",
    };
  }

  /**
   * Pillars #2, #7, #9 & #11:
   * Staple-First, Stock-Safe Smart Add-Ons with "Pay Less by Adding More" Arbitrage detection!
   */
  function getSmartAddOnSuggestions(products, cartMap, breakdown, options) {
    if (!breakdown || breakdown.isEmpty || !breakdown.nextTier) return [];
    const gap = breakdown.amountToNextTier;
    const currentItems = Object.entries(cartMap || {})
      .filter(([, q]) => q > 0)
      .map(([id, qty]) => {
        const p = (products || []).find((x) => x.id === id);
        return p ? { ...p, qty } : null;
      })
      .filter(Boolean);

    // Filter strictly to IN-STOCK everyday staples (Stock-Safe Add-On pillar!)
    const candidates = (products || []).filter((p) => {
      const inCart = cartMap && cartMap[p.id];
      return !inCart && p.inStock !== false && p.isStaple !== false && p.price <= Math.max(gap + 45, 99);
    });

    const scored = candidates.map((p) => {
      const simulated = calculateSmartFees([...currentItems, { ...p, qty: 1 }], options);
      const netDelta = simulated.grandTotal - breakdown.grandTotal;
      const unlocksNextTier = p.price >= gap;
      const isArbitrage = netDelta < 0; // Customer literally pays LESS total by adding this item!
      const isNearFree = netDelta >= 0 && netDelta <= 5 && unlocksNextTier;
      return {
        ...p,
        unlocksNextTier,
        netDelta,
        netSavingsByAdding: isArbitrage ? Math.abs(netDelta) : 0,
        isArbitrage,
        isNearFree,
        newGrandTotal: simulated.grandTotal,
      };
    });

    // Priority: 1) Net-Cheaper Arbitrage -> 2) Unlocks Next Tier -> 3) High Rating & Closest to gap
    scored.sort((a, b) => {
      if (a.isArbitrage !== b.isArbitrage) return a.isArbitrage ? -1 : 1;
      if (a.unlocksNextTier !== b.unlocksNextTier) return a.unlocksNextTier ? -1 : 1;
      const distA = Math.abs(a.price - gap);
      const distB = Math.abs(b.price - gap);
      if (distA !== distB) return distA - distB;
      return (b.rating || 4.5) - (a.rating || 4.5);
    });

    return scored.slice(0, 4);
  }

  /**
   * Acceptance Criterion #5: Guarantees displayed checkout amount === final payable amount.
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

  /**
   * Pillar #6 & #8: Contribution Margin & Store-Format AOV Simulator (8,523-row dataset model).
   */
  function simulateMarginImpact(params) {
    const p = params || {};
    const smallCutoff = Number(p.smallCutoff || 99);
    const freeDeliveryCutoff = Number(p.freeDeliveryCutoff || 199);
    const nudgeLiftPct = Number(p.nudgeLiftPct || 22); // % of mid-band carts upgraded over freeDeliveryCutoff
    const storeFormat = p.storeFormat || "High-Density Hub";
    const cityTier = p.cityTier || "All";

    // Baseline delivery + picking cost based on 10.9x outlet velocity gap
    const baseDeliveryCost = storeFormat === "High-Density Hub" ? 28 : 38;
    const tierFactor =
      cityTier === "Tier 1" ? 1.08 : cityTier === "Tier 2" ? 0.98 : cityTier === "Tier 3" ? 0.92 : 1.0;

    // Baseline distribution from 8,523-row dataset: 28.1% <99, 54.7% 99-198, 17.2% 199+
    const smallShare = Math.min(0.45, Math.max(0.12, 0.281 * (smallCutoff / 99)));
    const rawMidShare = Math.max(0.15, 0.547 * (freeDeliveryCutoff / 199) - (smallShare - 0.281));
    const upgradedShare = rawMidShare * (nudgeLiftPct / 100);
    const finalMidShare = Math.max(0.05, rawMidShare - upgradedShare);
    const highShare = Math.max(0.1, 1 - smallShare - finalMidShare);

    const avgSmallBasket = Math.round(smallCutoff * 0.68 * tierFactor);
    const avgMidBasket = Math.round(((smallCutoff + freeDeliveryCutoff) / 2) * tierFactor);
    const avgHighBasket = Math.round((freeDeliveryCutoff + 68) * tierFactor);

    const baselineAov = Math.round((0.281 * 68 + 0.547 * 148 + 0.172 * 265) * tierFactor);
    const projectedAov = Math.round(
      smallShare * avgSmallBasket + finalMidShare * avgMidBasket + highShare * avgHighBasket
    );

    const avgFeeRevenue = +(smallShare * 50 + finalMidShare * 30 + highShare * 3.5).toFixed(1);
    const grossMarginRate = 0.22;
    const grossMarginRupees = +(projectedAov * grossMarginRate).toFixed(1);
    const netContribution = +(grossMarginRupees + avgFeeRevenue - baseDeliveryCost).toFixed(1);
    const conversionLiftPct = +(8.5 + (nudgeLiftPct * 0.22) - (smallCutoff > 110 ? 2.5 : 0)).toFixed(1);

    return {
      baselineAov,
      projectedAov,
      aovDelta: projectedAov - baselineAov,
      avgFeeRevenue,
      deliveryCost: baseDeliveryCost,
      grossMarginRupees,
      netContribution,
      conversionLiftPct,
      upgradedPct: Math.round(upgradedShare * 100),
      marginHealthy: netContribution >= 12,
    };
  }

  const api = {
    SMART_FEE_CONFIG,
    formatINR,
    calculateSmartFees,
    getSmartAddOnSuggestions,
    verifyCheckoutParity,
    simulateMarginImpact,
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  } else {
    root.GrocerySmartFee = api;
  }
})(typeof window !== "undefined" ? window : globalThis);
