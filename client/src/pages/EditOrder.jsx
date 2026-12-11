import { useState, useEffect, useCallback, useRef, useMemo } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useSelector } from "react-redux";
import { STATES } from "../data/states";
import { selectRole } from "../store/authSlice";
import useBrand from "../hooks/useBrand";

const KNOWN_CARD_TYPES = ["Visa", "Mastercard", "Amex", "Discover"];
const CARD_TYPE_OPTIONS = [...KNOWN_CARD_TYPES, "Other"];

function formatCardNumberInput(value) {
  const digits = String(value || "").replace(/\D/g, "").slice(0, 19);
  return digits.replace(/(\d{4})(?=\d)/g, "$1 ");
}

/** Format expiry as MM/YY while typing (09 → 09/). */
function formatCardExpDateInput(value) {
  const digits = String(value || "").replace(/\D/g, "").slice(0, 4);
  if (digits.length === 0) return "";
  if (digits.length === 1) return digits;
  if (digits.length === 2) return `${digits}/`;
  return `${digits.slice(0, 2)}/${digits.slice(2)}`;
}

function resolveCardTypeChoice(savedType) {
  const t = String(savedType || "").trim();
  if (!t) return { choice: "", other: "" };
  if (KNOWN_CARD_TYPES.includes(t)) return { choice: t, other: "" };
  return { choice: "Other", other: t };
}

const REQUIRED_FIELD_LABELS = {
  orderNo: "Order No",
  salesAgent: "Sales Agent",
  fName: "First Name",
  lName: "Last Name",
  email: "Email",
  phone: "Phone",
  bAddressStreet: "Billing Street",
  bAddressCity: "Billing City",
  bAddressState: "Billing State",
  bAddressZip: "Billing Zip",
  bAddressAcountry: "Billing Country",
  paymentSource: "Payment Source",
  authorizationId: "Authorization ID",
  sAddressStreet: "Shipping Street",
  sAddressCity: "Shipping City",
  sAddressState: "Shipping State",
  sAddressZip: "Shipping Zip",
  sAddressAcountry: "Shipping Country",
  make: "Make",
  model: "Model",
  year: "Year",
  pReq: "Part Required",
  desc: "Description",
  warranty: "Warranty",
  warrantyField: "Warranty Units",
  vin: "VIN",
  soldP: "Sale Price",
  costP: "Est. Yard Price",
  shippingFee: "Est. Shipping",
  notes: "Order Notes",
};
import API from "../api";

const buildInitialFormData = () => ({
  // Order basics
  orderNo: "",
  salesAgent: "",
  orderDateDisplay: "",
  orderDateISO: "",
  orderStatus: "Placed",

  // Customer Info
  fName: "",
  lName: "",
  email: "",
  phone: "",
  altPhone: "",

  // Billing Info
  bName: "",
  bAddressStreet: "",
  bAddressCity: "",
  bAddressState: "",
  bAddressZip: "",
  bAddressAcountry: "",
  paymentSource: "",
  authorizationId: "",
  businessName: "",

  // Shipping Info
  attention: "",
  sAddressStreet: "",
  sAddressCity: "",
  sAddressState: "",
  sAddressZip: "",
  sAddressAcountry: "",

  // Part Info
  make: "",
  model: "",
  year: "",
  pReq: "",
  desc: "",
  warranty: "",
  warrantyField: "days",
  vin: "",
  partNo: "",

  // Price & GP
  soldP: "",
  chargedAmount: "",
  costP: "",
  shippingFee: "",
  salestax: "",
  grossProfit: "",
  cardNumber: "",
  cvv: "",
  cardType: "",
  cardExpDate: "",
  nameOnCard: "",
  notes: "",

  // Toggles
  expediteShipping: false,
  dsCall: false,
  programmingRequired: false,
  programmingCost: "",
  sameAsBilling: false,
});

function Toast({ toast, onClose }) {
  if (!toast) return null;

  const isError = toast.variant === "error";
  const background = isError ? "bg-red-100 text-red-900" : "bg-white text-black";
  const buttonStyles = isError
    ? "bg-red-500 text-white hover:bg-red-600"
    : "bg-[#04356d] text-white hover:bg-[#021f4b]";

  return (
    <div
      className={`fixed bottom-5 left-1/2 -translate-x-1/2 px-6 py-3 rounded-lg shadow-lg border border-gray-300 z-[200] text-sm font-medium flex items-center gap-4 ${background}`}
    >
      <span>{toast.message}</span>
      <button
        onClick={onClose}
        className={`ml-3 px-3 py-1 text-sm font-semibold rounded-md transition ${buttonStyles}`}
      >
        OK
      </button>
    </div>
  );
}

export default function EditOrder() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const userRole = useSelector(selectRole);
  const [orderNoInput, setOrderNoInput] = useState("");
  const [loadingOrder, setLoadingOrder] = useState(false);
  const [toast, setToast] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [formData, setFormData] = useState(buildInitialFormData());
  const [partNames, setPartNames] = useState([]);
  const [paymentSources, setPaymentSources] = useState([]);
  const [fieldErrors, setFieldErrors] = useState(new Set());
  const [cardTypeChoice, setCardTypeChoice] = useState("");
  const [cardTypeOther, setCardTypeOther] = useState("");
  const [showAddPaymentSource, setShowAddPaymentSource] = useState(false);
  const [newPaymentSourceName, setNewPaymentSourceName] = useState("");
  const [newPaymentSourceShowCardInfo, setNewPaymentSourceShowCardInfo] = useState(false);
  const [addingPaymentSource, setAddingPaymentSource] = useState(false);
  const [salesAgents, setSalesAgents] = useState([]);
  const [salesAgentsMap, setSalesAgentsMap] = useState({}); // firstName -> fullName mapping
  const [salesAgentsReverseMap, setSalesAgentsReverseMap] = useState({}); // fullName -> firstName mapping
  const brand = useBrand(); // 50STARS / PROLANE
  const originalSalesAgentRef = useRef(null); // Store original sales agent from loaded order

  const showCardInfo = useMemo(() => {
    const selected = String(formData.paymentSource || "").trim();
    if (!selected) return false;
    const match = paymentSources.find(
      (s) => String(s.name || "").trim().toLowerCase() === selected.toLowerCase()
    );
    if (match) return match.showCardInfo !== false;
    return false;
  }, [formData.paymentSource, paymentSources]);
  
  // Fetch sales agents from database (both brands, filtered by mapping)
  const fetchSalesAgents = useCallback(async () => {
    try {
      const getStoredFirstName = () => {
        if (typeof window === "undefined") return "";
        const stored = localStorage.getItem("firstName");
        return stored ? stored.trim() : "";
      };
      
      const storedFirstName = getStoredFirstName();
      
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
      
      // Fetch agents from both brands using custom headers
      const [data50STARS, dataPROLANE] = await Promise.all([
        API.get("/salesAgents", { headers: { "x-brand": "50STARS" } }).catch(() => ({ data: [] })),
        API.get("/salesAgents", { headers: { "x-brand": "PROLANE" } }).catch(() => ({ data: [] })),
      ]);
      
      // Create mapping: firstName -> fullName and fullName -> firstName
      const map = {};
      const reverseMap = {};
      let allAgents = [];
      
      // Combine agents from both brands, adding brand info
      (data50STARS.data || []).forEach((agent) => {
        map[agent.firstName] = agent.fullName;
        reverseMap[agent.fullName] = agent.firstName;
        allAgents.push({ ...agent, brand: "50STARS" });
      });
      (dataPROLANE.data || []).forEach((agent) => {
        map[agent.firstName] = agent.fullName;
        reverseMap[agent.fullName] = agent.firstName;
        allAgents.push({ ...agent, brand: "PROLANE" });
      });

      // Filter agents based on mapping if user has a mapping
      let filteredAgents = [];
      // PROTP uses same agents as PROLANE
      const effectiveBrand = brand === "PROTP" ? "PROLANE" : brand;
      if (storedFirstName && AGENT_BRAND_MAPPING[storedFirstName]) {
        const mappedAgent = AGENT_BRAND_MAPPING[storedFirstName];
        const user50STARS = allAgents.find(a => a.firstName === storedFirstName && a.brand === "50STARS");
        const mappedPROLANE = allAgents.find(a => a.firstName === mappedAgent && a.brand === "PROLANE");
        
        if (user50STARS) filteredAgents.push(user50STARS.firstName);
        if (mappedPROLANE) filteredAgents.push(mappedPROLANE.firstName);
      } else {
        // No mapping or user not in mapping - show all agents from current brand
        filteredAgents = allAgents
          .filter(agent => agent.brand === effectiveBrand)
          .map(agent => agent.firstName);
      }

      setSalesAgentsMap(map);
      setSalesAgentsReverseMap(reverseMap);
      setSalesAgents(filteredAgents.sort());
    } catch (err) {
      console.error("Error fetching sales agents:", err);
      // Fallback to empty arrays if API fails
      setSalesAgents([]);
      setSalesAgentsMap({});
      setSalesAgentsReverseMap({});
    }
  }, [brand]);

  // Fetch sales agents when brand changes
  useEffect(() => {
    fetchSalesAgents();
  }, [brand, fetchSalesAgents]);

  // Get first name from full name (for loading orders)
  const getFirstName = useCallback((fullName) => {
    if (!fullName) return "";
    const trimmed = fullName.trim();
    
    // First try reverse map (exact match)
    if (salesAgentsReverseMap[trimmed]) {
      return salesAgentsReverseMap[trimmed];
    }
    
    // Try case-insensitive match in reverse map
    const reverseMapKey = Object.keys(salesAgentsReverseMap).find(
      key => key.toLowerCase() === trimmed.toLowerCase()
    );
    if (reverseMapKey) {
      return salesAgentsReverseMap[reverseMapKey];
    }
    
    // If not found, try to extract first name (in case it's just a first name)
    const firstName = trimmed.split(" ")[0].trim();
    
    // If the extracted first name exists in our agents list, use it
    if (firstName && salesAgents.includes(firstName)) {
      return firstName;
    }
    
    // Try case-insensitive match in sales agents list
    const matchingAgent = salesAgents.find(
      agent => agent.toLowerCase() === firstName.toLowerCase()
    );
    if (matchingAgent) {
      return matchingAgent;
    }
    
    // Otherwise, return the extracted first name (might work if agents load later)
    return firstName || trimmed;
  }, [salesAgentsReverseMap, salesAgents]);

  // Update salesAgent in formData when sales agents are loaded (in case order was loaded before agents)
  useEffect(() => {
    if (!formData.orderNo || salesAgents.length === 0 || Object.keys(salesAgentsReverseMap).length === 0) {
      return;
    }
    
    // If we have an original sales agent from the loaded order, use it for conversion
    const originalAgent = originalSalesAgentRef.current;
    if (originalAgent) {
      const convertedFirstName = getFirstName(originalAgent);
      if (convertedFirstName && salesAgents.includes(convertedFirstName)) {
        // Only update if the current value doesn't match
        if (formData.salesAgent !== convertedFirstName) {
          console.log("[EditOrder] Updating sales agent after agents loaded:", { originalAgent, convertedFirstName });
          setFormData((prev) => ({ ...prev, salesAgent: convertedFirstName }));
        }
        // Clear the ref after successful conversion
        originalSalesAgentRef.current = null;
        return;
      }
    }
    
    // Fallback: if current salesAgent is not in the dropdown options, try to convert it
    const currentAgent = (formData.salesAgent || "").trim();
    if (currentAgent) {
      const isInDropdown = salesAgents.some(agent => agent.toLowerCase() === currentAgent.toLowerCase());
      
      if (!isInDropdown) {
        // Try to convert full name to first name
        const convertedFirstName = getFirstName(currentAgent);
        if (convertedFirstName && convertedFirstName !== currentAgent) {
          const isValidAgent = salesAgents.some(agent => agent.toLowerCase() === convertedFirstName.toLowerCase());
          if (isValidAgent) {
            // Find the exact match (case-sensitive) from salesAgents
            const exactMatch = salesAgents.find(agent => agent.toLowerCase() === convertedFirstName.toLowerCase());
            if (exactMatch) {
              setFormData((prev) => ({ ...prev, salesAgent: exactMatch }));
            }
          }
        }
      }
    }
  }, [salesAgents, salesAgentsReverseMap, formData.orderNo, formData.salesAgent, getFirstName]);

  // Get role with fallback to localStorage (like Sidebar does)
  const role = userRole ?? (() => {
    try {
      const raw = localStorage.getItem("auth");
      if (raw) return JSON.parse(raw)?.user?.role || undefined;
    } catch {}
    return localStorage.getItem("role") || undefined;
  })();

  const userEmail = (() => {
    try {
      const raw = localStorage.getItem("auth");
      if (raw) return JSON.parse(raw)?.user?.email || undefined;
    } catch {}
    return localStorage.getItem("email") || undefined;
  })();

  const isAuthorized =
    role === "Admin" ||
    role === "Sales" ||
    String(userEmail || "").trim().toLowerCase() === "50starsauto104@gmail.com";

  // Check if user is Admin, Sales, or authorized email (only after role is loaded)
  useEffect(() => {
    // Wait for role/email to be available before checking
    if (role === undefined && !userEmail) return;
    
    if (!isAuthorized) {
      setToast({
        message: "Access denied. Admin or Sales access required.",
        variant: "error",
      });
      setTimeout(() => navigate("/dashboard"), 2000);
    }
  }, [role, userEmail, isAuthorized, navigate]);

  // Helper to clear error when field is updated
  const handleFieldChange = (fieldKey, value) => {
    setFormData((prev) => ({ ...prev, [fieldKey]: value }));
    if (fieldErrors.has(fieldKey)) {
      setFieldErrors((prev) => {
        const next = new Set(prev);
        next.delete(fieldKey);
        return next;
      });
    }
  };

  useEffect(() => {
    fetchParts();
    fetchPaymentSources();
  }, []);

  const normalizeWarrantyField = useCallback((quantity, unit) => {
    const base = (unit || "").replace(/s$/i, "");
    if (!quantity || quantity === 0) return `${base}s` || "days";
    return quantity === 1 ? base : `${base}s`;
  }, []);

  async function fetchParts() {
    try {
      const res = await API.get("/parts");
      setPartNames(res.data);
    } catch (err) {
      console.error("Error fetching parts:", err);
    }
  }

  async function fetchPaymentSources() {
    try {
      const res = await API.get("/payment-sources");
      setPaymentSources(Array.isArray(res.data) ? res.data : []);
    } catch (err) {
      console.error("Error fetching payment sources:", err);
    }
  }

  async function handlePartChange(value) {
    if (value === "add_new_part") {
      const newPart = prompt("Enter new part name:");
      if (newPart && newPart.trim() !== "") {
        try {
          await API.post("/parts", { name: newPart.trim() });
          await fetchParts();
          setFormData({ ...formData, pReq: newPart.trim() });
        } catch (err) {
          alert(err.response?.data?.message || "Error adding part");
        }
      }
    } else {
      setFormData({ ...formData, pReq: value });
    }
  }

  function handlePaymentSourceChange(value) {
    if (value === "add_new_payment_source") {
      setNewPaymentSourceName("");
      setNewPaymentSourceShowCardInfo(false);
      setShowAddPaymentSource(true);
      return;
    }
    handleFieldChange("paymentSource", value);
  }

  async function submitNewPaymentSource() {
    const name = String(newPaymentSourceName || "").trim();
    if (!name) {
      alert("Enter a payment source name.");
      return;
    }
    try {
      setAddingPaymentSource(true);
      await API.post("/payment-sources", {
        name,
        showCardInfo: Boolean(newPaymentSourceShowCardInfo),
      });
      await fetchPaymentSources();
      handleFieldChange("paymentSource", name);
      setShowAddPaymentSource(false);
      setNewPaymentSourceName("");
      setNewPaymentSourceShowCardInfo(false);
    } catch (err) {
      alert(err.response?.data?.error || err.response?.data?.message || "Error adding payment source");
    } finally {
      setAddingPaymentSource(false);
    }
  }

  const billingZipTimer = useRef(null);
  const shippingZipTimer = useRef(null);

  const fetchZipDetails = useCallback(async (zipRaw) => {
    const trimmed = (zipRaw || "").trim();
    if (!trimmed) return null;

    try {
      const res = await API.get("/utils/zip-lookup", { params: { zip: trimmed } });
      return res.data || null;
    } catch (error) {
      console.debug("ZIP lookup skipped", error);
      return null;
    }
  }, []);

  useEffect(() => {
    const zip = formData.bAddressZip;
    if (billingZipTimer.current) clearTimeout(billingZipTimer.current);
    if (!zip) return;

    billingZipTimer.current = setTimeout(async () => {
      const result = await fetchZipDetails(zip);
      if (result) {
        setFormData((prev) => ({
          ...prev,
          bAddressCity: result.city || prev.bAddressCity,
          bAddressState: result.state || prev.bAddressState,
          bAddressAcountry: result.country || prev.bAddressAcountry,
        }));
      }
    }, 400);

    return () => {
      if (billingZipTimer.current) clearTimeout(billingZipTimer.current);
    };
  }, [formData.bAddressZip, fetchZipDetails]);

  useEffect(() => {
    const zip = formData.sAddressZip;
    if (shippingZipTimer.current) clearTimeout(shippingZipTimer.current);
    if (!zip) return;

    shippingZipTimer.current = setTimeout(async () => {
      const result = await fetchZipDetails(zip);
      if (result) {
        setFormData((prev) => ({
          ...prev,
          sAddressCity: result.city || prev.sAddressCity,
          sAddressState: result.state || prev.sAddressState,
          sAddressAcountry: result.country || prev.sAddressAcountry,
        }));
      }
    }, 400);

    return () => {
      if (shippingZipTimer.current) clearTimeout(shippingZipTimer.current);
    };
  }, [formData.sAddressZip, fetchZipDetails]);

  // Helper functions for date formatting
  const pad = (num) => String(num).padStart(2, "0");
  const getDallasOffset = (date) => {
    const jan = new Date(date.getFullYear(), 0, 1).getTimezoneOffset();
    const jul = new Date(date.getFullYear(), 6, 1).getTimezoneOffset();
    const isDST = Math.max(jan, jul) !== date.getTimezoneOffset();
    const offsetHours = isDST ? -5 : -6;
    return `${offsetHours > 0 ? "-" : "+"}${String(
      Math.abs(offsetHours)
    ).padStart(2, "0")}:00`;
  };

  const formatOrderDate = (orderDate) => {
    if (!orderDate) return { display: "", iso: "" };
    
    // Handle both Date objects and ISO strings
    const date = orderDate instanceof Date ? orderDate : new Date(orderDate);
    if (isNaN(date.getTime())) return { display: "", iso: "" };

    // Format for display (Dallas timezone)
    const dallasFormatter = new Intl.DateTimeFormat("en-US", {
      timeZone: "America/Chicago",
      year: "numeric",
      month: "long",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });

    const parts = dallasFormatter.formatToParts(date);
    const year = parts.find((p) => p.type === "year").value;
    const monthName = parts.find((p) => p.type === "month").value;
    const day = parts.find((p) => p.type === "day").value;
    const hour = parts.find((p) => p.type === "hour").value;
    const minute = parts.find((p) => p.type === "minute").value;

    const displayDate = `${day} ${monthName}, ${year} ${hour}:${minute}`;

    // Format ISO string (Dallas timezone)
    const tzOffset = getDallasOffset(date);
    const monthNumber = new Date(
      date.toLocaleString("en-US", { timeZone: "America/Chicago" })
    ).getMonth() + 1;
    const isoDallas = `${year}-${pad(monthNumber)}-${pad(day)}T${hour}:${minute}:00.000${tzOffset}`;

    return { display: displayDate, iso: isoDallas };
  };

  // Fetch order when order number is entered
  const handleLoadOrder = async (orderNo = null) => {
    // Normalize order number: trim whitespace and handle any encoding issues
    const orderNoToLoad = (orderNo || orderNoInput || "").trim();
    console.log("[EditOrder] handleLoadOrder called with:", { orderNo, orderNoInput, orderNoToLoad });
    
    if (!orderNoToLoad) {
      setToast({ message: "Please enter an order number.", variant: "error" });
      return;
    }

    setLoadingOrder(true);
    setToast(null);
    try {
      // Encode the order number for URL, but ensure it's properly trimmed first
      const encodedOrderNo = encodeURIComponent(orderNoToLoad);
      const res = await API.get(`/orders/${encodedOrderNo}`);
      const order = res.data;

      // Format order date if it exists
      const dateFormatted = formatOrderDate(order.orderDate);

      // Convert sales agent full name to first name for dropdown
      // Store original for later conversion if agents load after order
      const orderSalesAgent = (order.salesAgent || "").trim();
      originalSalesAgentRef.current = orderSalesAgent; // Store original for later use
      
      let salesAgentFirstName = "";
      if (orderSalesAgent) {
        if (Object.keys(salesAgentsReverseMap).length > 0 && salesAgents.length > 0) {
          // Sales agents are loaded, use proper conversion
          salesAgentFirstName = getFirstName(orderSalesAgent);
          console.log("[EditOrder] Converting sales agent:", { orderSalesAgent, salesAgentFirstName, reverseMap: salesAgentsReverseMap });
        } else {
          // Sales agents not loaded yet, extract first word as fallback
          salesAgentFirstName = orderSalesAgent.split(" ")[0].trim();
          console.log("[EditOrder] Sales agents not loaded, using extracted first name:", salesAgentFirstName);
        }
      }

      // Map order data to form data
      setFormData({
        orderNo: order.orderNo || "",
        salesAgent: salesAgentFirstName,
        orderDateDisplay: order.orderDateDisplay || dateFormatted.display,
        orderDateISO: order.orderDateISO || dateFormatted.iso,
        orderStatus: order.orderStatus || "Placed",

        // Customer Info
        fName: order.fName || "",
        lName: order.lName || "",
        email: order.email || "",
        phone: order.phone || "",
        altPhone: order.altPhone || "",

        // Billing Info
        bName: order.bName || "",
        businessName: order.businessName || "",
        bAddressStreet: order.bAddressStreet || "",
        bAddressCity: order.bAddressCity || "",
        bAddressState: order.bAddressState || "",
        bAddressZip: order.bAddressZip || "",
        bAddressAcountry: order.bAddressAcountry || "",
      paymentSource: order.paymentSource || "",
      authorizationId: order.authorizationId || "",

        // Shipping Info
        attention: order.attention || order.sAttention || "",
        sAddressStreet: order.sAddressStreet || "",
        sAddressCity: order.sAddressCity || "",
        sAddressState: order.sAddressState || "",
        sAddressZip: order.sAddressZip || "",
        sAddressAcountry: order.sAddressAcountry || "",
        sameAsBilling: false,

        // Part Info
        make: order.make || "",
        model: order.model || "",
        year: order.year || "",
        pReq: order.pReq || "",
        desc: order.desc || "",
        warranty: order.warranty || "",
        warrantyField: (() => {
          // Normalize warrantyField to plural form to match dropdown options
          const field = (order.warrantyField || "days").toLowerCase();
          if (field === "day" || field === "days") return "days";
          if (field === "month" || field === "months") return "months";
          if (field === "year" || field === "years") return "years";
          return "days"; // default fallback
        })(),
        vin: order.vin || "",
        partNo: order.partNo || "",

        // Price & GP
        soldP: order.soldP || "",
        chargedAmount: order.chargedAmount || order.soldP || "",
        costP: order.costP || "",
        shippingFee: order.shippingFee || "",
        salestax: order.salestax || "",
        grossProfit: order.grossProfit || "",
        cardNumber: (() => {
          const raw =
            order.cardNumber ||
            order.cardNumberMasked ||
            (order.last4digits ? `**** **** **** ${order.last4digits}` : "");
          if (!raw) return "";
          if (/\*/.test(raw)) return raw;
          return formatCardNumberInput(raw);
        })(),
        cvv: order.cvv || "",
        cardType: order.cardType || "",
        cardExpDate: order.cardExpDate || "",
        nameOnCard: order.nameOnCard || "",
        notes: Array.isArray(order.notes) ? order.notes.join("\n") : (order.notes || ""),

        // Toggles
        expediteShipping: order.expediteShipping === true || order.expediteShipping === "true",
        dsCall: order.dsCall === true || order.dsCall === "true",
        programmingRequired: order.programmingRequired === true || order.programmingRequired === "true",
        programmingCost: order.programmingCostQuoted || order.programmingCost || "",
      });

      const cardTypeResolved = resolveCardTypeChoice(order.cardType);
      setCardTypeChoice(cardTypeResolved.choice);
      setCardTypeOther(cardTypeResolved.other);

      setToast({ message: `Order ${order.orderNo} loaded successfully!`, variant: "success" });
    } catch (err) {
      console.error("Error loading order:", err);
      const message = err?.response?.data?.message || "Order not found";
      setToast({ message, variant: "error" });
    } finally {
      setLoadingOrder(false);
    }
  };

  // Load order from URL params if orderNo is provided
  useEffect(() => {
    const orderNoFromUrl = searchParams.get("orderNo");
    if (orderNoFromUrl && orderNoFromUrl.trim() && !formData.orderNo) {
      setOrderNoInput(orderNoFromUrl.trim());
      // Auto-load the order
      handleLoadOrder(orderNoFromUrl.trim());
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  // Calculate GP
  useEffect(() => {
    const quoted = parseFloat(formData.soldP) || 0;
    const yardPrice = parseFloat(formData.costP) || 0;
    const shipping = parseFloat(formData.shippingFee) || 0;

    const salesTax = quoted * 0.05; // always 5%
    const grossProfit = quoted - yardPrice - shipping - salesTax;

    setFormData((prev) => ({
      ...prev,
      salestax: salesTax.toFixed(2),
      grossProfit: grossProfit.toFixed(2),
    }));
  }, [formData.soldP, formData.costP, formData.shippingFee]);

  // SUBMIT HANDLER
  const handleSubmit = async (e) => {
    e.preventDefault();

    if (!formData.orderNo) {
      setToast({ message: "Please load an order first.", variant: "error" });
      return;
    }

    setToast(null);
    setFieldErrors(new Set());

    const missingFieldKeys = Object.entries(REQUIRED_FIELD_LABELS)
      .filter(([key]) => {
        const value = formData[key];
        if (typeof value === "boolean") return false;
        if (key === "notes") {
          if (Array.isArray(value)) {
            return value.map((n) => String(n ?? "").trim()).filter(Boolean).length === 0;
          }
          return String(value ?? "").trim() === "";
        }
        return String(value ?? "").trim() === "";
      })
      .map(([key]) => key);

    const missingFields = missingFieldKeys.map((key) => REQUIRED_FIELD_LABELS[key]);

    if (formData.programmingRequired && !String(formData.programmingCost || "").trim()) {
      missingFields.push("Programming Cost");
      missingFieldKeys.push("programmingCost");
    }

    if (missingFields.length) {
      setFieldErrors(new Set(missingFieldKeys));
      setToast({
        message: `Please fill all required fields: ${missingFields.join(", ")}.`,
        variant: "error",
      });
      return;
    }

    const cardDigits = showCardInfo
      ? String(formData.cardNumber || "").replace(/\D/g, "")
      : "";
    const cardLooksMasked = showCardInfo && /\*/.test(String(formData.cardNumber || ""));

    if (showCardInfo) {
      // Allow legacy masked/last4 on edit; require full PAN only when entering a new number
      if (!cardLooksMasked && cardDigits.length > 0 && (cardDigits.length < 13 || cardDigits.length > 19) && cardDigits.length !== 4) {
        setFieldErrors((prev) => new Set([...prev, "cardNumber"]));
        setToast({
          message: "Enter a valid Card Number (13–19 digits), or keep the existing masked value.",
          variant: "error",
        });
        return;
      }
      if (!cardDigits) {
        setFieldErrors((prev) => new Set([...prev, "cardNumber"]));
        setToast({ message: "Card Number is required.", variant: "error" });
        return;
      }
    }

    let resolvedCardType = "";
    if (showCardInfo) {
      if (cardTypeChoice === "Other") {
        resolvedCardType = String(cardTypeOther || "").trim();
        if (!resolvedCardType) {
          setFieldErrors((prev) => new Set([...prev, "cardType"]));
          setToast({ message: "Enter the card type when Other is selected.", variant: "error" });
          return;
        }
      } else {
        resolvedCardType = cardTypeChoice || "";
      }
    }

    if (!/^[\w-.]+@([\w-]+\.)+[\w-]{2,4}$/.test((formData.email || "").trim())) {
      setToast({ message: "Enter a valid email address.", variant: "error" });
      return;
    }

    if (!/^\d{10}$/.test((formData.phone || "").replace(/\D/g, ""))) {
      setToast({ message: "Enter a 10-digit phone number.", variant: "error" });
      return;
    }

    try {
      setSubmitting(true);
      const firstName = localStorage.getItem("firstName") || "";

      const warrantyQty = parseInt(formData.warranty, 10) || 0;
      const warrantyUnit = normalizeWarrantyField(
        warrantyQty,
        formData.warrantyField
      );

      // Build payload, ensuring attention is used instead of sAttention
      const { sAttention, ...formDataWithoutSAttention } = formData;
      
      // Convert notes string to array if needed (backend expects array)
      const notesArray = formData.notes 
        ? (Array.isArray(formData.notes) 
            ? formData.notes 
            : String(formData.notes).split('\n').filter(n => n.trim()))
        : [];
      
      const soldPNum = parseFloat(formData.soldP) || 0;
      const chargedNum = parseFloat(formData.chargedAmount) || soldPNum;

      const payload = {
        ...formDataWithoutSAttention,
        bName: formData.businessName || formData.bName,
        warranty: warrantyQty,
        warrantyField: warrantyUnit,
        customerName: `${formData.fName} ${formData.lName}`.trim(),
        programmingCostQuoted: formData.programmingRequired
          ? formData.programmingCost
          : "",
        notes: notesArray,
        chargedAmount: chargedNum,
        orderStatus: formData.orderStatus, // Preserve existing orderStatus
        salesAgent: formData.salesAgent, // Save only firstName to database (for filtering compatibility)
        // Convert boolean toggles to strings (backend expects strings)
        expediteShipping: formData.expediteShipping ? "true" : "false",
        dsCall: formData.dsCall ? "true" : "false",
        programmingRequired: formData.programmingRequired ? "true" : "false",
        cardNumber: showCardInfo ? formData.cardNumber : "",
        cvv: showCardInfo ? formData.cvv : "",
        last4digits: showCardInfo ? cardDigits.slice(-4) : formData.last4digits || "",
        cardType: showCardInfo ? resolvedCardType : formData.cardType || "",
        nameOnCard: showCardInfo ? formData.nameOnCard : formData.nameOnCard || "",
        cardExpDate: showCardInfo ? formData.cardExpDate : formData.cardExpDate || "",
        // Update orderDate if Admin changed it
        ...(role === "Admin" && formData.orderDateISO ? { orderDate: new Date(formData.orderDateISO) } : {}),
      };

      await API.put(`/orders/${encodeURIComponent(formData.orderNo)}?firstName=${encodeURIComponent(firstName)}`, payload);

      setToast({ message: `Order ${formData.orderNo} updated successfully!`, variant: "success" });
    } catch (err) {
      console.error(err);
      const message = err?.response?.data?.message || "Error updating order";
      setToast({ message, variant: "error" });
    } finally {
      setSubmitting(false);
    }
  };

  // Show loading state while role is being determined
  if (role === undefined && !userEmail) {
    return (
      <div className="h-screen flex items-center justify-center">
        <div className="text-white text-xl">Loading...</div>
      </div>
    );
  }

  if (!isAuthorized) {
    return (
      <div className="h-screen flex items-center justify-center">
        <div className="text-white text-xl">Access denied. Admin, Sales, or authorized access required.</div>
      </div>
    );
  }

  return (
    <div className="h-screen flex flex-col p-6">
      <h1 className="text-3xl font-bold text-white mb-4">Edit Order</h1>

      {/* Order Number Input */}
      <div className="mb-6 flex gap-4 items-end">
        <div className="flex-1 max-w-md">
          <label className="block text-white mb-2">Enter Order Number</label>
          <input
            type="text"
            placeholder="Enter Order No"
            value={orderNoInput}
            onChange={(e) => setOrderNoInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                handleLoadOrder();
              }
            }}
            className="w-full p-2 border bg-white/20 text-white placeholder-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-400 border-gray-300"
          />
        </div>
        <button
          type="button"
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            if (!loadingOrder && orderNoInput.trim()) {
              handleLoadOrder();
            }
          }}
          disabled={loadingOrder || !orderNoInput.trim()}
          className={`px-6 py-2 bg-gradient-to-r from-[#504fad] to-[#5a80c7] text-white font-semibold rounded-xl shadow-lg transition ${
            loadingOrder || !orderNoInput.trim()
              ? "opacity-70 cursor-not-allowed"
              : "hover:scale-105"
          }`}
        >
          {loadingOrder ? "Loading..." : "Load Order"}
        </button>
      </div>

      <form className="flex-1 overflow-y-auto overflow-x-auto" onSubmit={handleSubmit}>
        <div className="min-w-[1100px] md:min-w-0 md:w-full">
          {/* 🔹 Order Header */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6 mb-6">
            <Section title="Order No">
              <Input
                placeholder="Enter Order No"
                value={formData.orderNo}
                onChange={(e) => handleFieldChange("orderNo", e.target.value)}
                error={fieldErrors.has("orderNo")}
                disabled
              />
            </Section>

            <Section title="Sales Agent">
              <Dropdown
                placeholder="Select Sales Agent"
                options={salesAgents.length > 0 ? salesAgents : []}
                value={formData.salesAgent || ""}
                onChange={(e) => handleFieldChange("salesAgent", e.target.value)}
                error={fieldErrors.has("salesAgent")}
              />
              {formData.salesAgent && !salesAgents.includes(formData.salesAgent) && salesAgents.length > 0 && (
                <p className="text-xs text-yellow-300 mt-1">
                  Note: "{formData.salesAgent}" will be converted when you save
                </p>
              )}
            </Section>

            <Section title="Order Date">
              {role === "Admin" ? (
                <input
                  type="datetime-local"
                  value={(() => {
                    // Convert stored ISO (Dallas-based) to datetime-local format (YYYY-MM-DDTHH:mm)
                    // by slicing the string directly, avoiding Date/timezone conversions.
                    if (!formData.orderDateISO) return "";
                    const m = String(formData.orderDateISO).match(
                      /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/
                    );
                    return m ? `${m[1]}T${m[2]}` : "";
                  })()}
                  onChange={(e) => {
                    const value = e.target.value; // "YYYY-MM-DDTHH:mm"
                    if (!value) return;

                    // Parse the pieces directly from the string (no Date/timezone conversion)
                    const m = value.match(
                      /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/
                    );
                    if (!m) return;

                    const [, year, month, day, hour, minute] = m;

                    // Keep whatever offset we already had, or default to -06:00
                    const existingIso = String(formData.orderDateISO || "");
                    const offsetMatch = existingIso.match(/([+-]\d{2}:\d{2})$/);
                    const offset = offsetMatch ? offsetMatch[1] : "-06:00";

                    // Build new ISO string without changing wall time
                    const isoDallas = `${year}-${month}-${day}T${hour}:${minute}:00.000${offset}`;

                    // Simple display string like "03 December, 2025 14:30"
                    const MONTH_NAMES = [
                      "January",
                      "February",
                      "March",
                      "April",
                      "May",
                      "June",
                      "July",
                      "August",
                      "September",
                      "October",
                      "November",
                      "December",
                    ];
                    const monthIndex = parseInt(month, 10) - 1;
                    const monthName =
                      monthIndex >= 0 && monthIndex < 12
                        ? MONTH_NAMES[monthIndex]
                        : month;
                    const displayDay = day.padStart(2, "0");
                    const displayDate = `${displayDay} ${monthName}, ${year} ${hour}:${minute}`;

                    setFormData((prev) => ({
                      ...prev,
                      orderDateDisplay: displayDate,
                      orderDateISO: isoDallas,
                    }));
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      const form = e.target.closest("form");
                      if (form) {
                        form.requestSubmit();
                      }
                    }
                  }}
                  className="w-full p-2 border bg-white/20 text-white rounded-md focus:outline-none focus:ring-2 border-gray-300 focus:ring-blue-400"
                />
              ) : (
                <>
                  <Input placeholder="Order Date" value={formData.orderDateDisplay} disabled />
                  <input type="hidden" value={formData.orderDateISO} />
                </>
              )}
            </Section>
          </div>

          {/* Main Sections */}
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-6 mb-6">
            {/* 🟦 Customer Info */}
            <Section title="Customer Info">
              <Input
                placeholder="First Name"
                value={formData.fName}
                onChange={(e) => handleFieldChange("fName", e.target.value)}
                error={fieldErrors.has("fName")}
              />
              <Input
                placeholder="Last Name"
                value={formData.lName}
                onChange={(e) => handleFieldChange("lName", e.target.value)}
                error={fieldErrors.has("lName")}
              />
              <Input
                placeholder="Email"
                type="email"
                value={formData.email}
                onChange={(e) => handleFieldChange("email", e.target.value)}
                error={fieldErrors.has("email")}
              />
              <Input
                placeholder="Phone"
                value={formData.phone}
                onChange={(e) => handleFieldChange("phone", e.target.value)}
                error={fieldErrors.has("phone")}
              />
              <Input
                placeholder="Alt Phone"
                value={formData.altPhone}
                onChange={(e) => setFormData({ ...formData, altPhone: e.target.value })}
              />
            </Section>

            {/* 🟧 Billing Info */}
            <Section title="Billing Info">
              <Input
                placeholder="Billing Name"
                value={formData.bName}
                onChange={(e) => handleFieldChange("bName", e.target.value)}
                error={fieldErrors.has("bName")}
              />
              <Input
                placeholder="Address"
                value={formData.bAddressStreet}
                onChange={(e) => handleFieldChange("bAddressStreet", e.target.value)}
                error={fieldErrors.has("bAddressStreet")}
              />
              <Input
                placeholder="City"
                value={formData.bAddressCity}
                onChange={(e) => handleFieldChange("bAddressCity", e.target.value)}
                error={fieldErrors.has("bAddressCity")}
              />

              {/* ✅ State Dropdown */}
              <select
                className={`w-full p-2 border rounded-md bg-white/20 text-white focus:outline-none focus:ring-2 ${
                  fieldErrors.has("bAddressState")
                    ? "border-red-500 focus:ring-red-400"
                    : "border-gray-300 focus:ring-blue-400"
                }`}
                value={formData.bAddressState}
                onChange={(e) => handleFieldChange("bAddressState", e.target.value)}
              >
                <option value="">Select State/Province</option>
                {STATES.map((s) => (
                  <option key={s.code} value={s.code} className="text-black">
                    {s.name}
                  </option>
                ))}
              </select>

              <Dropdown
                placeholder="Country"
                options={["US", "Canada"]}
                value={formData.bAddressAcountry}
                onChange={(e) => handleFieldChange("bAddressAcountry", e.target.value)}
                error={fieldErrors.has("bAddressAcountry")}
              />

              <Input
                placeholder="Zip"
                value={formData.bAddressZip}
                onChange={(e) => handleFieldChange("bAddressZip", e.target.value)}
                error={fieldErrors.has("bAddressZip")}
              />
              <select
                className={`w-full h-[42px] p-2 border bg-white/20 text-white rounded-md focus:outline-none focus:ring-2 ${
                  fieldErrors.has("paymentSource")
                    ? "border-red-500 focus:ring-red-400"
                    : "border-gray-300 focus:ring-blue-400"
                }`}
                value={formData.paymentSource}
                onChange={(e) => handlePaymentSourceChange(e.target.value)}
              >
                <option value="">Payment Source</option>
                {paymentSources.map((source) => (
                  <option key={source._id || source.name} value={source.name} className="text-black">
                    {source.name}
                  </option>
                ))}
                {formData.paymentSource &&
                  !paymentSources.some((s) => s.name === formData.paymentSource) && (
                    <option value={formData.paymentSource} className="text-black">
                      {formData.paymentSource}
                    </option>
                  )}
                <option value="add_new_payment_source" className="text-blue-600 font-semibold">
                  Add Payment Source
                </option>
              </select>
              <Input
                placeholder="Authorization ID"
                value={formData.authorizationId}
                onChange={(e) => handleFieldChange("authorizationId", e.target.value)}
                error={fieldErrors.has("authorizationId")}
              />
            </Section>

            {/* Shipping Info */}
            <Section title="Shipping Info">
              <Checkbox
                label="Same as Billing"
                checked={formData.sameAsBilling}
                onChange={(e) => {
                  const isChecked = e.target.checked;
                  setFormData((prev) => ({
                    ...prev,
                    sameAsBilling: isChecked,
                    ...(isChecked
                      ? {
                          attention: prev.bName,
                          sAddressStreet: prev.bAddressStreet,
                          sAddressCity: prev.bAddressCity,
                          sAddressState: prev.bAddressState,
                          sAddressZip: prev.bAddressZip,
                          sAddressAcountry: prev.bAddressAcountry,
                        }
                      : {
                          attention: "",
                          sAddressStreet: "",
                          sAddressCity: "",
                          sAddressState: "",
                          sAddressZip: "",
                          sAddressAcountry: "",
                        }),
                  }));
                }}
              />

              <Input
                placeholder="Business Name"
                value={formData.businessName}
                onChange={(e) => setFormData({ ...formData, businessName: e.target.value })}
              />
              <Input
                placeholder="Attention"
                value={formData.attention}
                onChange={(e) => handleFieldChange("attention", e.target.value)}
                error={fieldErrors.has("attention")}
              />
              <Input
                placeholder="Address"
                value={formData.sAddressStreet}
                onChange={(e) => handleFieldChange("sAddressStreet", e.target.value)}
                error={fieldErrors.has("sAddressStreet")}
              />
              <Input
                placeholder="City"
                value={formData.sAddressCity}
                onChange={(e) => handleFieldChange("sAddressCity", e.target.value)}
                error={fieldErrors.has("sAddressCity")}
              />
              <select
                className={`w-full p-2 border rounded-md bg-white/20 text-white focus:outline-none focus:ring-2 ${
                  fieldErrors.has("sAddressState")
                    ? "border-red-500 focus:ring-red-400"
                    : "border-gray-300 focus:ring-blue-400"
                }`}
                value={formData.sAddressState}
                onChange={(e) => handleFieldChange("sAddressState", e.target.value)}
              >
                <option value="">Select State/Province</option>
                {STATES.map((s) => (
                  <option key={s.code} value={s.code} className="text-black">
                    {s.name}
                  </option>
                ))}
              </select>
              <Dropdown
                placeholder="Country"
                options={["US", "Canada"]}
                value={formData.sAddressAcountry}
                onChange={(e) => handleFieldChange("sAddressAcountry", e.target.value)}
                error={fieldErrors.has("sAddressAcountry")}
              />
              <Input
                placeholder="Zip"
                value={formData.sAddressZip}
                onChange={(e) => handleFieldChange("sAddressZip", e.target.value)}
                error={fieldErrors.has("sAddressZip")}
              />
            </Section>

            {/* Part Info */}
            <Section title="Part Info">
              <Input
                placeholder="Year"
                value={formData.year}
                onChange={(e) => handleFieldChange("year", e.target.value)}
                error={fieldErrors.has("year")}
              />
              <Input
                placeholder="Make"
                value={formData.make}
                onChange={(e) => handleFieldChange("make", e.target.value)}
                error={fieldErrors.has("make")}
              />
              <Input
                placeholder="Model"
                value={formData.model}
                onChange={(e) => handleFieldChange("model", e.target.value)}
                error={fieldErrors.has("model")}
              />
              <select
                className={`w-full p-2 border rounded-md bg-white/20 text-white focus:outline-none focus:ring-2 ${
                  fieldErrors.has("pReq")
                    ? "border-red-500 focus:ring-red-400"
                    : "border-gray-300 focus:ring-blue-400"
                }`}
                value={formData.pReq}
                onChange={(e) => {
                  handlePartChange(e.target.value);
                  if (fieldErrors.has("pReq")) {
                    setFieldErrors((prev) => {
                      const next = new Set(prev);
                      next.delete("pReq");
                      return next;
                    });
                  }
                }}
              >
                <option value="">Select Part Required</option>
                {partNames.map((p) => (
                  <option key={p._id} value={p.name} className="text-black">
                    {p.name}
                  </option>
                ))}
                <option value="add_new_part" className="text-blue-600 font-semibold">
                  Add New Part
                </option>
              </select>
              <Input
                placeholder="Description"
                value={formData.desc}
                onChange={(e) => handleFieldChange("desc", e.target.value)}
                error={fieldErrors.has("desc")}
              />
              <div className="grid grid-cols-2 gap-2">
                <Input
                  placeholder="Warranty"
                  type="number"
                  value={formData.warranty}
                  onChange={(e) => handleFieldChange("warranty", e.target.value)}
                  error={fieldErrors.has("warranty")}
                />
                <select
                  className={`w-full p-2 border rounded-md bg-white/20 text-white focus:outline-none focus:ring-2 ${
                    fieldErrors.has("warrantyField")
                      ? "border-red-500 focus:ring-red-400"
                      : "border-gray-300 focus:ring-blue-400"
                  }`}
                  value={formData.warrantyField}
                  onChange={(e) => handleFieldChange("warrantyField", e.target.value)}
                >
                  <option value="days" className="text-black">
                    {Number(formData.warranty) === 1 ? "Day" : "Day(s)"}
                  </option>
                  <option value="months" className="text-black">
                    {Number(formData.warranty) === 1 ? "Month" : "Month(s)"}
                  </option>
                  <option value="years" className="text-black">
                    {Number(formData.warranty) === 1 ? "Year" : "Year(s)"}
                  </option>
                </select>
              </div>
              <Input
                placeholder="VIN"
                value={formData.vin}
                onChange={(e) => handleFieldChange("vin", e.target.value)}
                error={fieldErrors.has("vin")}
              />
              <Input
                placeholder="Part No"
                value={formData.partNo}
                onChange={(e) => setFormData({ ...formData, partNo: e.target.value })}
              />
            </Section>

            {/* Price & GP */}
            <Section title="Price & GP">
              <Input
                placeholder="Sale Price"
                prefix="$"
                value={formData.soldP}
                onChange={(e) => {
                  const value = e.target.value;
                  handleFieldChange("soldP", value);
                  // Auto-fill chargedAmount with soldP value if chargedAmount is empty or matches previous soldP
                  if (!formData.chargedAmount || formData.chargedAmount === formData.soldP) {
                    setFormData((prev) => ({ ...prev, chargedAmount: value }));
                  }
                }}
                error={fieldErrors.has("soldP")}
              />
              <Input
                placeholder="Charged Price"
                prefix="$"
                value={formData.chargedAmount}
                onChange={(e) => handleFieldChange("chargedAmount", e.target.value)}
              />
              <div className="grid grid-cols-2 gap-2">
                <Input
                  placeholder="Est. Price"
                  prefix="$"
                  value={formData.costP}
                  onChange={(e) => handleFieldChange("costP", e.target.value)}
                  error={fieldErrors.has("costP")}
                />
                <Input
                  placeholder="Est. Shipping"
                  prefix="$"
                  value={formData.shippingFee}
                  onChange={(e) => handleFieldChange("shippingFee", e.target.value)}
                  error={fieldErrors.has("shippingFee")}
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <Input placeholder="Sales Tax" prefix="%" value="5" disabled />
                <Input placeholder="Estimated GP" prefix="$" value={formData.grossProfit}
                  onChange={(e) => setFormData({ ...formData, grossProfit: e.target.value })} />
              </div>
              {showCardInfo && (
                <>
                  <Input
                    placeholder="Name on Card"
                    value={formData.nameOnCard}
                    onChange={(e) => handleFieldChange("nameOnCard", e.target.value)}
                  />
                  <Input
                    placeholder="Card Number"
                    name="ord-pan-ref"
                    autoComplete="new-password"
                    dataFormType="other"
                    value={formData.cardNumber}
                    onChange={(e) => {
                      const raw = e.target.value;
                      if (/\*/.test(raw)) {
                        handleFieldChange("cardNumber", raw);
                      } else {
                        handleFieldChange("cardNumber", formatCardNumberInput(raw));
                      }
                    }}
                    error={fieldErrors.has("cardNumber")}
                  />
                  <div className="grid grid-cols-2 gap-2">
                    <Input
                      placeholder="CVV"
                      type="text"
                      name="ord-sec-ref"
                      inputMode="numeric"
                      autoComplete="new-password"
                      dataFormType="other"
                      value={formData.cvv}
                      onChange={(e) => handleFieldChange("cvv", e.target.value.replace(/\D/g, "").slice(0, 4))}
                    />
                    <Input
                      placeholder="MM/YY"
                      name="ord-exp-ref"
                      inputMode="numeric"
                      autoComplete="new-password"
                      dataFormType="other"
                      value={formData.cardExpDate}
                      onChange={(e) =>
                        handleFieldChange("cardExpDate", formatCardExpDateInput(e.target.value))
                      }
                    />
                  </div>
                  <Dropdown
                    placeholder="Card Type"
                    options={CARD_TYPE_OPTIONS}
                    value={cardTypeChoice}
                    onChange={(e) => {
                      const next = e.target.value;
                      setCardTypeChoice(next);
                      if (next !== "Other") setCardTypeOther("");
                      setFieldErrors((prev) => {
                        const n = new Set(prev);
                        n.delete("cardType");
                        return n;
                      });
                    }}
                    error={fieldErrors.has("cardType")}
                  />
                  {cardTypeChoice === "Other" && (
                    <Input
                      placeholder="Enter card type"
                      value={cardTypeOther}
                      onChange={(e) => setCardTypeOther(e.target.value)}
                      error={fieldErrors.has("cardType")}
                    />
                  )}
                </>
              )}
              <Input
                placeholder="Order Notes (required)"
                value={formData.notes}
                onChange={(e) => {
                  setFormData({ ...formData, notes: e.target.value });
                  setFieldErrors((prev) => {
                    if (!prev.has("notes")) return prev;
                    const n = new Set(prev);
                    n.delete("notes");
                    return n;
                  });
                }}
                error={fieldErrors.has("notes")}
              />

              <Checkbox
                label="Expedite Shipping"
                checked={formData.expediteShipping}
                onChange={(e) => setFormData({ ...formData, expediteShipping: e.target.checked })}
              />
              <Checkbox
                label="DS Call"
                checked={formData.dsCall}
                onChange={(e) => setFormData({ ...formData, dsCall: e.target.checked })}
              />
              <Checkbox
                label="Programming Required"
                checked={formData.programmingRequired}
                onChange={(e) =>
                  setFormData({
                    ...formData,
                    programmingRequired: e.target.checked,
                    programmingCost: e.target.checked ? "70" : "",
                  })
                }
              />
              {formData.programmingRequired && (
                <Input
                  placeholder="Programming Cost"
                  prefix="$"
                  value={formData.programmingCost}
                  onChange={(e) => {
                    handleFieldChange("programmingCost", e.target.value);
                  }}
                  error={fieldErrors.has("programmingCost")}
                />
              )}
            </Section>
          </div>
        </div>

        {/* Submit Button */}
        <div className="flex mt-6">
          <button
            type="submit"
            disabled={submitting || !formData.orderNo}
            className={`px-6 py-3 bg-gradient-to-r from-[#504fad] to-[#5a80c7] text-white font-semibold rounded-xl shadow-lg transition ${
              submitting || !formData.orderNo
                ? "opacity-70 cursor-not-allowed"
                : "hover:scale-105"
            }`}
          >
            {submitting ? "Saving..." : "Update Order"}
          </button>
        </div>
      </form>

      {showAddPaymentSource && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <div className="w-full max-w-md rounded-2xl bg-[#1e293b] p-5 text-white shadow-xl border border-white/20">
            <h3 className="text-lg font-semibold mb-3">Add Payment Source</h3>
            <Input
              placeholder="Payment Source Name"
              value={newPaymentSourceName}
              onChange={(e) => setNewPaymentSourceName(e.target.value)}
            />
            <div className="mt-4 space-y-2">
              <div className="text-sm text-white/80">Show Card Info?</div>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="radio"
                  name="editShowCardInfo"
                  checked={newPaymentSourceShowCardInfo === true}
                  onChange={() => setNewPaymentSourceShowCardInfo(true)}
                />
                Show Card Info
              </label>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="radio"
                  name="editShowCardInfo"
                  checked={newPaymentSourceShowCardInfo === false}
                  onChange={() => setNewPaymentSourceShowCardInfo(false)}
                />
                Do not show Card Info
              </label>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                className="px-4 py-2 rounded-lg border border-white/30"
                onClick={() => setShowAddPaymentSource(false)}
                disabled={addingPaymentSource}
              >
                Cancel
              </button>
              <button
                type="button"
                className="px-4 py-2 rounded-lg bg-blue-600 disabled:opacity-60"
                onClick={submitNewPaymentSource}
                disabled={addingPaymentSource}
              >
                {addingPaymentSource ? "Saving..." : "Save"}
              </button>
            </div>
          </div>
        </div>
      )}

      <Toast toast={toast} onClose={() => setToast(null)} />
    </div>
  );
}

/* COMPONENTS */
function Section({ title, children }) {
  return (
    <div className="bg-white/30 dark:bg-white/5 text-white p-4 rounded-2xl shadow-md backdrop-blur-sm flex flex-col gap-2">
      <h3 className="text-md font-semibold mb-1">{title}</h3>
      {children}
    </div>
  );
}

function Input({ placeholder, type = "text", prefix, value, onChange, disabled, error = false, autoComplete, name, inputMode, dataFormType }) {
  return (
    <div className="flex">
      {prefix && (
        <span
          className={`px-2 flex items-center bg-gray-200 text-gray-800 rounded-l-md border ${
            error ? "border-red-500" : "border-gray-300"
          }`}
        >
          {prefix}
        </span>
      )}
      <input
        type={type}
        name={name}
        inputMode={inputMode}
        placeholder={placeholder}
        value={value}
        onChange={onChange}
        disabled={disabled}
        autoComplete={autoComplete || "off"}
        data-form-type={dataFormType}
        data-lpignore="true"
        data-1p-ignore="true"
        className={`w-full p-2 border bg-white/20 text-white placeholder-gray-300 rounded-md focus:outline-none focus:ring-2 ${
          prefix ? "rounded-l-none" : ""
        } ${
          error
            ? "border-red-500 focus:ring-red-400"
            : "border-gray-300 focus:ring-blue-400"
        } ${
          disabled ? "opacity-60 cursor-not-allowed" : ""
        }`}
      />
    </div>
  );
}

function Dropdown({ placeholder, options, value, onChange, error = false }) {
  return (
    <select
      className={`w-full h-[42px] p-2 border bg-white/20 text-white rounded-md focus:outline-none focus:ring-2 ${
        error
          ? "border-red-500 focus:ring-red-400"
          : "border-gray-300 focus:ring-blue-400"
      }`}
      value={value}
      onChange={onChange}
    >
      <option value="">{placeholder}</option>
      {options.map((opt) => (
        <option key={opt} value={opt} className="text-black">
          {opt}
        </option>
      ))}
    </select>
  );
}

function Checkbox({ label, checked, onChange }) {
  return (
    <label className="flex items-center space-x-2">
      <input
        type="checkbox"
        checked={checked}
        onChange={onChange}
        className="w-4 h-4 accent-blue-500"
      />
      <span>{label}</span>
    </label>
  );
}

