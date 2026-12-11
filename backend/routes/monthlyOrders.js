// /routes/monthlyOrders.js
import express from 'express';
import moment from 'moment-timezone';
import { google } from 'googleapis';
import { getOrderModelForBrand } from '../models/Order.js';
import Team from '../models/Team.js';
import { requireAuth, allow } from '../middleware/auth.js';
import { sendSalesReportEmail } from '../services/sendSalesReportEmail.js';
import { isCommonTeam, teamSeesAllOrders } from '../../shared/constants/teams.js';
import { canAssignOrders } from '../../shared/constants/assignOrdersAccess.js';
import { appendTeamAssignHistory } from '../utils/teamAssignHistory.js';

const router = express.Router();
const TZ = 'America/Chicago';
const toDoubleOrZero = (field) => ({
  $convert: {
    input: `$${field}`,
    to: "double",
    onError: 0,
    onNull: 0,
  },
});

// Mapping from 50STARS agent firstName to PROLANE agent firstName
const AGENT_BRAND_MAPPING = {
  "Richard": "Victor",
  "Mark": "Sam",
  "David": "Steve",
  "Michael": "Charlie",
  "Dipsikha": "Dipsikha", // Same for both brands
  "James": "Justin",
  "Tristan": "Jonathan",
};

// Utility: build date range from query
function buildDateRange(q) {
  const { start, end, month, year } = q;

  // Manual date range (calendar picker)
  if (start && end) {
    const startMoment = moment.tz(start, TZ).startOf("day");
    const endExclusiveMoment = moment.tz(end, TZ).endOf("day").add(1, "millisecond");

    return {
      startDate: startMoment.toDate(),
      endDate: endExclusiveMoment.toDate(),
      exclusiveEnd: true,
    };
  }

  // Month + year path
  if (month && year) {
    const monthIndex = isNaN(month)
      ? { Jan:0, Feb:1, Mar:2, Apr:3, May:4, Jun:5, Jul:6, Aug:7, Sep:8, Oct:9, Nov:10, Dec:11 }[month]
      : parseInt(month, 10) - 1;

    const y = parseInt(year, 10);
    if (isNaN(monthIndex) || isNaN(y)) throw new Error("Invalid month/year");

    const startDateMoment = moment.tz({ year: y, month: monthIndex }, TZ).startOf("month");
    const endExclusiveMoment = startDateMoment.clone().add(1, "month");

    const startDate = startDateMoment.toDate();
    const endDate = endExclusiveMoment.toDate();

    console.log(" Final query range (DST-safe):", startDate, "to <", endDate);
    return { startDate, endDate, exclusiveEnd: true };
  }

  throw new Error("Provide either start/end or month/year");
}



// GET /orders/monthlyOrders  (secured)
router.get('/', requireAuth, allow('Admin', 'Sales', 'Support'), async (req, res) => {
  try {
    const {
      page = 1,
      limit = 25,
      q,
      sortBy,
      sortOrder = 'asc',
      salesAgent, // optional query param (Admin only)
      addressType, // optional: Residential | Business
      hasYards,
      anyYardPaymentStatus,
      yardExpediteOnly,
      toBeReimbursed,
      upsClaimTicked,
      collectRefundTicked,
      collectRefundPendingOnly,
      refundCollectedOnly,
      cardNotChargedOnly,
      start,
      end,
      month,
      year,
      orderStatus,
    } = req.query;

    // 1) Date range
    const { startDate, endDate, exclusiveEnd } = buildDateRange({ start, end, month, year });
    console.log("Final query range (computed in route):", startDate, exclusiveEnd ? `to < ${endDate}` : endDate);
    // 2) Base query
    const query = {
      orderDate: exclusiveEnd
        ? { $gte: startDate, $lt: endDate }
        : { $gte: startDate, $lte: endDate },
    };

    // 3) Text search
    if (q && q.trim()) {
      const rx = new RegExp(q.trim(), 'i');
      const or = [
        { orderNo: rx }, { customerName: rx }, { fName: rx }, { lName: rx },
        { salesAgent: rx }, { phone: rx }, { email: rx }, { pReq: rx },
        { desc: rx }, { partNo: rx }, { make: rx }, { model: rx },
        { trackingNo: rx }, // top-level trackingNo (if exists)
        { additionalInfo: { $elemMatch: { yardName: rx } } },
        { additionalInfo: { $elemMatch: { status: rx } } },
        { additionalInfo: { $elemMatch: { expShipDate: rx } } },
        { additionalInfo: { $elemMatch: { trackingNo: rx } } }, // trackingNo array within additionalInfo (regex matches any element)
        { additionalInfo: { $elemMatch: { customerTrackingNumberReplacement: rx } } },
        { additionalInfo: { $elemMatch: { yardTrackingNumber: rx } } },
        { additionalInfo: { $elemMatch: { returnTrackingCust: rx } } },
      ];
      const maybeNum = Number(q.trim());
      if (Number.isFinite(maybeNum)) {
        or.push({ year: maybeNum });
        or.push({ year: q.trim() }); // if stored as string
      }
      query.$or = or;
    }
    let additionalInfoElemMatch = null;
    if (String(hasYards || "").toLowerCase() === "true") {
      query["additionalInfo.0"] = { $exists: true };
    }
    if (anyYardPaymentStatus && String(anyYardPaymentStatus).trim()) {
      additionalInfoElemMatch = {
        ...(additionalInfoElemMatch || {}),
        paymentStatus: String(anyYardPaymentStatus).trim(),
      };
    }
    if (String(yardExpediteOnly || "").toLowerCase() === "true") {
      additionalInfoElemMatch = {
        ...(additionalInfoElemMatch || {}),
        $and: [
          ...((additionalInfoElemMatch && additionalInfoElemMatch.$and) || []),
          {
            $or: [{ yardExpedite: true }, { yardExpedite: "true" }],
          },
        ],
      };
      // Hide terminal statuses from the expedite shipping queue
      query.$and = [
        ...(Array.isArray(query.$and) ? query.$and : []),
        {
          orderStatus: {
            $not: /^(order\s+cancelled|refunded|dispute(\s*2)?|order\s+fulfilled|voided)$/i,
          },
        },
      ];
    }
    if (String(toBeReimbursed || "").toLowerCase() === "true") {
      query.toBeReimbursed = { $in: [true, "true"] };
    }
    if (String(upsClaimTicked || "").toLowerCase() === "true") {
      // Ticked AND refund not yet collected (No or empty).
      additionalInfoElemMatch = {
        ...(additionalInfoElemMatch || {}),
        upsClaimCheckbox: "Ticked",
        refundStatus: { $ne: "Refund collected" },
      };
    }
    if (String(collectRefundTicked || "").toLowerCase() === "true") {
      additionalInfoElemMatch = {
        ...(additionalInfoElemMatch || {}),
        collectRefundCheckbox: "Ticked",
      };
    }
    if (String(collectRefundPendingOnly || "").toLowerCase() === "true") {
      // Ticked AND refund not yet collected (No or empty).
      additionalInfoElemMatch = {
        ...(additionalInfoElemMatch || {}),
        collectRefundCheckbox: "Ticked",
        refundStatus: { $ne: "Refund collected" },
      };
    }
    if (String(refundCollectedOnly || "").toLowerCase() === "true") {
      // Any refund method (Card / UPS Claim / Store Credit) that has been collected.
      additionalInfoElemMatch = {
        ...(additionalInfoElemMatch || {}),
        refundStatus: "Refund collected",
        $and: [
          ...((additionalInfoElemMatch && additionalInfoElemMatch.$and) || []),
          {
            $or: [
              { collectRefundCheckbox: "Ticked" },
              { upsClaimCheckbox: "Ticked" },
              { storeCreditCheckbox: "Ticked" },
            ],
          },
        ],
      };
    }
    if (String(cardNotChargedOnly || "").toLowerCase() === "true") {
      // Include:
      // 1) Non-PO-cancelled yards with empty / "Card not charged" payment
      // 2) PO-cancelled yards only when paymentStatus is still unset
      //    (exclude once set to "Card charged" or "Card not charged")
      const paymentUnsetOr = [
        { paymentStatus: { $exists: false } },
        { paymentStatus: null },
        { paymentStatus: "" },
      ];
      additionalInfoElemMatch = {
        ...(additionalInfoElemMatch || {}),
        $and: [
          ...((additionalInfoElemMatch && additionalInfoElemMatch.$and) || []),
          {
            $or: [
              {
                $and: [
                  { status: { $not: /po\s*cancel/i } },
                  {
                    $or: [
                      ...paymentUnsetOr,
                      { paymentStatus: /^card not charged$/i },
                    ],
                  },
                ],
              },
              {
                $and: [
                  { status: /po\s*cancel/i },
                  { $or: paymentUnsetOr },
                ],
              },
            ],
          },
        ],
      };
    }
    if (orderStatus && String(orderStatus).trim()) {
      const escapedOrderStatus = String(orderStatus).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      query.orderStatus = new RegExp(`^${escapedOrderStatus}$`, 'i');
    }
    if (additionalInfoElemMatch) {
      query.additionalInfo = {
        ...(query.additionalInfo || {}),
        $elemMatch: additionalInfoElemMatch,
      };
    }

    // 4) RBAC — enforce row-level access
    // Common / Mavericks see every order; Sales without that see own agent only.
    const seesAll = teamSeesAllOrders(req.user?.team);
    if (req.user.role === 'Sales' && !seesAll) {
      // Match either exact firstName or full name starting with firstName
      // This handles both: "Richard" (new format) and "Richard Parker" (old format)
      const firstName = req.user.firstName;
      if (!firstName) {
        console.warn('[monthlyOrders] Sales user has no firstName, skipping salesAgent filter');
      } else {
        // Get mapped agent name for PROLANE brand
        const mappedFirstName = (req.brand === 'PROLANE' && AGENT_BRAND_MAPPING[firstName]) 
          ? AGENT_BRAND_MAPPING[firstName] 
          : firstName;
        
        // Build regex patterns for both the original and mapped firstName
        const escapedFirstName = firstName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const escapedMappedName = mappedFirstName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        
        // Pattern matches: exact firstName OR firstName followed by space and any characters
        // Examples: "Richard" matches, "Richard Parker" matches, "RichardParker" does NOT match
        const pattern1 = `^${escapedFirstName}(?:\\s.*|$)`;
        const pattern2 = `^${escapedMappedName}(?:\\s.*|$)`;
        
        // If mapped name is different, include both patterns
        if (mappedFirstName !== firstName) {
          query.salesAgent = { $in: [
            new RegExp(pattern1, 'i'),
            new RegExp(pattern2, 'i')
          ]};
          console.log(`[monthlyOrders] Sales filter (PROLANE): firstName="${firstName}" -> mapped="${mappedFirstName}", patterns=["${pattern1}", "${pattern2}"]`);
        } else {
          query.salesAgent = new RegExp(pattern1, 'i');
          console.log(`[monthlyOrders] Sales filter: firstName="${firstName}", pattern="${pattern1}"`);
        }
      }
    } else if (req.user.role === 'Admin' && salesAgent) {
      // Admin can filter by any agent via query
      query.salesAgent = new RegExp(salesAgent.trim(), 'i');
    }

    if (addressType) {
      const at = String(addressType).trim();
      if (at && at !== 'Select' && at !== 'All') {
        const escaped = at.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        query.addressType = new RegExp(`^${escaped}$`, 'i');
      }
    }
    // Support: no extra restriction (only date/search)

    // 5) Sorting
    const SORT_MAP = {
      orderDate: 'orderDate',
      orderNo: 'orderNo',
      pReq: 'pReq',
      salesAgent: 'salesAgent',
      customerName: 'customerName', // custom below
      yardName: 'additionalInfo.0.yardName',
      orderStatus: 'orderStatus',
    };
    const dir = sortOrder === 'desc' ? -1 : 1;

    // 6) Projection
    const projectFields = {
      orderDate: 1,
      orderNo: 1,
      salesAgent: 1,
      teamOrder: 1,
      salesOrigin: 1,
      leadOrigin: 1,
      saleOrigin: 1,
      customerName: 1,
      fName: 1,
      lName: 1,
      soldP: 1,
      paymentSource: 1, 
      grossProfit: 1,
      actualGP: 1,
      toBeReimbursed: 1,
      reimbursementAmount: 1,
      reimbursementDate: 1,
      orderStatus: 1,
      pReq: 1,
      additionalInfo: 1,
      email: 1,
      phone: 1,
      bAddressCity: 1,
      bAddressState: 1,
      bAddressZip: 1,
      bAddressStreet: 1,
      bAddressAcountry: 1,
      sAddressCity: 1,
      sAddressState: 1,
      sAddressZip: 1,
      sAddressStreet: 1,
      sAddressAcountry: 1,
      addressType: 1,
      businessName: 1,
      desc: 1,
      partNo: 1,
      warranty: 1,
      warrantyField: 1,
      vin: 1,
      programmingRequired: 1,
      programmingCostQuoted: 1,
      year: 1,
      make: 1,
      model: 1,
    };

    const pageNum = Math.max(1, parseInt(page, 10));
    const limitNum = Math.max(1, parseInt(limit, 10));
    const skip = (pageNum - 1) * limitNum;

    const Order = getOrderModelForBrand(req.brand);

    // Pages that compute their own totals client-side (refund/claims lists) can skip
    // the expensive GP + payment-source aggregation, which otherwise scans every
    // matching order (incl. large additionalInfo arrays) on every request.
    const wantTotals = String(req.query.skipTotals || "").toLowerCase() !== "true";

    const [totalOrders, totalsAgg] = await Promise.all([
      Order.countDocuments(query),
      wantTotals
        ? Order.aggregate([
        { $match: query },
        {
          $facet: {
            gp: [
              {
                $group: {
                  _id: null,
                  totalEstGP: { $sum: toDoubleOrZero("grossProfit") },
                  totalActualGP: { $sum: toDoubleOrZero("actualGP") },
                },
              },
            ],
            paymentSources: [
              {
                $group: {
                  _id: {
                    $trim: {
                      input: { $ifNull: ["$paymentSource", ""] },
                    },
                  },
                  totalSoldP: { $sum: toDoubleOrZero("soldP") },
                  count: { $sum: 1 },
                },
              },
              {
                $project: {
                  _id: 0,
                  source: {
                    $cond: [{ $eq: ["$_id", ""] }, "Unknown / Not Set", "$_id"],
                  },
                  totalSoldP: 1,
                  count: 1,
                },
              },
              { $sort: { source: 1 } },
            ],
          },
        },
          ])
        : Promise.resolve([]),
    ]);
    const totalsDoc = totalsAgg?.[0] || {};
    const gpDoc = totalsDoc?.gp?.[0] || {};
    const paymentSourceTotals = Array.isArray(totalsDoc?.paymentSources)
      ? totalsDoc.paymentSources
      : [];
    const totalPaymentSourceAmount = paymentSourceTotals.reduce(
      (sum, row) => sum + (Number(row?.totalSoldP) || 0),
      0
    );

    // 7) Special sort: full customer name
    if (sortBy === 'customerName') {
      const pipeline = [
        { $match: query },
        {
          $addFields: {
            fullName: {
              $trim: {
                input: {
                  $ifNull: [
                    '$customerName',
                    { $concat: [{ $ifNull: ['$fName', ''] }, ' ', { $ifNull: ['$lName', ''] }] },
                  ],
                },
              },
            },
          },
        },
        { $sort: { fullName: dir, _id: 1 } },
        { $skip: skip },
        { $limit: limitNum },
        { $project: projectFields },
      ];
      const orders = await Order.aggregate(pipeline)
        .collation({ locale: 'en', strength: 2 });

      return res.json({
        totalOrders,
        currentPage: pageNum,
        totalPages: Math.ceil(totalOrders / limitNum),
        orders,
        totalEstGP: Number(gpDoc.totalEstGP) || 0,
        totalActualGP: Number(gpDoc.totalActualGP) || 0,
        paymentSourceTotals,
        totalPaymentSourceAmount,
      });
    }

    // 8) Normal sort path
    const sortSpec = SORT_MAP[sortBy]
      ? { [SORT_MAP[sortBy]]: dir, _id: 1 }
      : { orderDate: -1, _id: 1 };

    const orders = await Order.find(query, projectFields)
      .collation({ locale: 'en', strength: 2 })
      .sort(sortSpec)
      .skip(skip)
      .limit(limitNum)
      .lean();

    return res.json({
      totalOrders,
      currentPage: pageNum,
      totalPages: Math.ceil(totalOrders / limitNum),
      orders,
      totalEstGP: Number(gpDoc.totalEstGP) || 0,
      totalActualGP: Number(gpDoc.totalActualGP) || 0,
      paymentSourceTotals,
      totalPaymentSourceAmount,
    });
  } catch (err) {
    console.error('Error fetching monthly orders:', err);
    const msg = err?.message?.includes('Provide either start/end')
      ? err.message
      : 'Internal server error';
    return res.status(500).json({ message: msg });
  }
});

/**
 * GET /orders/monthlyOrders/customer-export
 * Admin only. CSV of customer contact fields for the chosen date range and part.
 */
router.get("/customer-export", requireAuth, allow("Admin"), async (req, res) => {
  try {
    const { start, end, month, year, part, parts } = req.query;
    const { startDate, endDate, exclusiveEnd } = buildDateRange({ start, end, month, year });
    const query = {
      orderDate: exclusiveEnd
        ? { $gte: startDate, $lt: endDate }
        : { $gte: startDate, $lte: endDate },
    };

    const selectedParts = [];
    const pushPart = (value) => {
      const name = String(value || "").trim();
      if (!name || name.toLowerCase() === "all") return;
      selectedParts.push(name);
    };
    const rawParts = parts ?? part;
    if (Array.isArray(rawParts)) {
      rawParts.forEach(pushPart);
    } else if (rawParts) {
      const text = String(rawParts).trim();
      if (text.startsWith("[")) {
        try {
          const parsed = JSON.parse(text);
          if (Array.isArray(parsed)) parsed.forEach(pushPart);
          else pushPart(text);
        } catch {
          pushPart(text);
        }
      } else {
        pushPart(text);
      }
    }
    if (selectedParts.length) {
      query.pReq = {
        $in: selectedParts.map(
          (name) => new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i")
        ),
      };
    }

    const Order = getOrderModelForBrand(req.brand);
    const orders = await Order.find(query)
      .select("fName lName email phone bAddressAcountry sAddressAcountry bAddressZip sAddressZip orderDate")
      .sort({ orderDate: 1 })
      .lean();

    const header = ["First Name", "Last Name", "Email", "Phone", "Country Code", "Zipcode"];

    const clientEmail = String(process.env.GCP_CLIENT_EMAIL || "").trim();
    const privateKey = String(process.env.GCP_PRIVATE_KEY || "").trim();
    const spreadsheetId = String(process.env.LOGIN_TRACKING_SHEET_ID || "").trim();
    if (!clientEmail || !privateKey || !spreadsheetId) {
      return res.status(500).json({
        message:
          "Google Sheets is not configured. Set GCP_CLIENT_EMAIL, GCP_PRIVATE_KEY, and LOGIN_TRACKING_SHEET_ID.",
      });
    }

    // The service account can edit the existing workbook, but cannot create a new file.
    const auth = new google.auth.JWT({
      email: clientEmail,
      key: privateKey.replace(/\\n/g, "\n"),
      scopes: ["https://www.googleapis.com/auth/spreadsheets"],
    });
    const sheets = google.sheets({ version: "v4", auth });
    const rangeLabel = `${moment.tz(startDate, TZ).format("YYYY-MM-DD")} to ${moment
      .tz(endDate, TZ)
      .subtract(1, "millisecond")
      .format("YYYY-MM-DD")}`;
    const sheetTitle = `Contacts ${rangeLabel} ${moment.tz(TZ).format("HHmmss")}`
      .replace(/[\\/?*[\]:]/g, " ")
      .slice(0, 99);

    const added = await sheets.spreadsheets.batchUpdate({
      spreadsheetId,
      requestBody: {
        requests: [{ addSheet: { properties: { title: sheetTitle } } }],
      },
    });
    const sheetId = added.data.replies?.[0]?.addSheet?.properties?.sheetId;
    const values = [
      header,
      ...orders.map((order) => [
        order.fName || "",
        order.lName || "",
        order.email || "",
        order.phone || "",
        order.bAddressAcountry || order.sAddressAcountry || "",
        order.bAddressZip || order.sAddressZip || "",
      ]),
    ];
    await sheets.spreadsheets.values.update({
      spreadsheetId,
      range: `'${sheetTitle}'!A1`,
      valueInputOption: "RAW",
      requestBody: { values },
    });

    const url = `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit#gid=${sheetId ?? 0}`;
    return res.json({
      url,
      spreadsheetId,
      sheetTitle,
      rowCount: orders.length,
    });
  } catch (err) {
    console.error("Error exporting customer contacts:", err);
    const googleMessage = err?.response?.data?.error?.message;
    const msg = err?.message?.includes("Provide either start/end") ||
      err?.message?.includes("Invalid month/year")
      ? err.message
      : googleMessage || err?.message || "Failed to export customer contacts";
    return res.status(500).json({ message: msg });
  }
});

/**
 * PATCH /orders/monthlyOrders/:orderNo/assign-team
 * Assign (or reassign) any order to an ops team — for backfilling previous orders.
 * Admin + assign-allowlisted emails only. Appends orderHistory.
 */
router.patch('/:orderNo/assign-team', requireAuth, async (req, res) => {
  try {
    if (!canAssignOrders(req.user)) {
      return res.status(403).json({
        message:
          'Access denied. Only Admin or authorized emails can assign orders.',
      });
    }

    const orderNo = String(req.params.orderNo || '').trim();
    const teamName = String(req.body?.teamOrder || req.body?.team || '').trim();

    if (!orderNo) {
      return res.status(400).json({ message: 'Order number is required.' });
    }
    if (!teamName) {
      return res.status(400).json({ message: 'Team is required.' });
    }
    if (isCommonTeam(teamName)) {
      return res.status(400).json({
        message: 'Cannot assign orders to the Common team. Pick an ops team.',
      });
    }

    const team = await Team.findOne({
      teamName: {
        $regex: new RegExp(
          `^${teamName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`,
          'i'
        ),
      },
    }).lean();

    if (!team) {
      return res.status(404).json({ message: 'Team not found.' });
    }

    const Order = getOrderModelForBrand(req.brand);
    const order = await Order.findOne({ orderNo });
    if (!order) {
      return res.status(404).json({ message: 'Order not found.' });
    }

    const prevTeam = String(order.teamOrder || '').trim() || '—';
    const nextTeam = team.teamName;
    if (prevTeam.toLowerCase() === String(nextTeam).toLowerCase()) {
      return res.json(order);
    }

    order.teamOrder = nextTeam;
    appendTeamAssignHistory(order, {
      prevTeam,
      nextTeam,
      by: req.user?.firstName || req.user?.email || 'System',
    });

    await order.save();

    try {
      const io = req.app.get('io');
      if (io) io.emit('orderUpdated', order);
    } catch (e) {
      console.warn('[ws] monthlyOrders assign-team broadcast failed', e);
    }

    return res.json(order);
  } catch (err) {
    console.error('Error assigning team on monthly order:', err);
    return res.status(500).json({
      message: 'Failed to assign team',
      error: err?.message,
    });
  }
});

/* POST /orders/monthlyOrders/send-sales-report — Admin or 50starsauto110@gmail.com */
router.post('/send-sales-report', requireAuth, allow('Admin', 'Sales', 'Support'), async (req, res) => {
  try {
    const role = String(req.user?.role || '').trim();
    const email = String(req.user?.email || '').trim().toLowerCase();
    const isAdmin = role === 'Admin';
    const isAuthorizedEmail = email === '50starsauto110@gmail.com';
    if (!isAdmin && !isAuthorizedEmail) {
      return res.status(403).json({
        message: 'Access denied. Admin or 50starsauto110@gmail.com only.',
      });
    }

    const { start, end, month, year } = req.body || {};
    const result = await sendSalesReportEmail({ start, end, month, year });
    return res.json({
      ok: true,
      message: 'Sales report email sent.',
      dayLabel: result.dayLabel,
      agentCount: result.rows.length,
      totals: result.totals,
      recipients: result.recipients,
    });
  } catch (err) {
    console.error('Error sending sales report:', err);
    const msg =
      err?.message?.includes('Provide either start/end') ||
      err?.message?.includes('Invalid month/year')
        ? err.message
        : err?.message || 'Failed to send sales report';
    return res.status(500).json({ message: msg });
  }
});

export default router;
