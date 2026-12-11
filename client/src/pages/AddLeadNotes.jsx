import { useMemo, useState, useEffect, useRef } from "react";
import { useNavigate } from "react-router-dom";
import API from "../api";
import UnifiedDatePicker from "../components/UnifiedDatePicker";
import AgentDropdown from "../components/AgentDropdown";
import moment from "moment-timezone";
import { formatInTimeZone } from "date-fns-tz";
import { FaEye } from "react-icons/fa";
import { setCurrentBrand } from "../utils/brand";

// Mapping from 50STARS agent firstName to PROLANE agent firstName (same as AddOrder.jsx)
const AGENT_BRAND_MAPPING = {
  Richard: "Victor",
  Mark: "Sam",
  David: "Steve",
  Michael: "Charlie",
  Dipsikha: "Dipsikha", // Same for both brands
  Dipshika: "Dipsikha", // Handle alternate spelling for safety
  James: "Justin",
  Tristan: "Jonathan",
};

const LEAD_STATUS_OPTIONS = [
  "Voice Mail",
  "Quoted",
  "Sale",
  "Not in Service",
  "Call not connected",
  "Duplicate",
  "Expensive",
  "Invalid",
  "Need New",
  "No Part",
  "No Number",
  "Spanish customer",
  "VIN",
  "Wrong description",
  "wrong Number",
  "Others",
];

function readAuthFromStorage() {
  try {
    const raw = localStorage.getItem("auth");
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        role: parsed?.user?.role || localStorage.getItem("role") || undefined,
        firstName: parsed?.user?.firstName || undefined,
      };
    }
  } catch (err) {
    console.warn("Failed to parse auth storage", err);
  }

  return {
    role: localStorage.getItem("role") || undefined,
    firstName: localStorage.getItem("firstName") || undefined,
  };
}

const AddLeadNotes = ({ embedded = false, prefill }) => {
  const { role, firstName } = useMemo(() => readAuthFromStorage(), []);
  const navigate = useNavigate();
  
  // Get email from storage
  const email = useMemo(() => {
    try {
      const raw = localStorage.getItem("auth");
      if (raw) {
        const parsed = JSON.parse(raw);
        return parsed?.user?.email || localStorage.getItem("email") || undefined;
      }
    } catch (err) {
      console.warn("Failed to parse auth storage", err);
    }
    return localStorage.getItem("email") || undefined;
  }, []);
  
  const isSales = role === "Sales";

  const createEmptyForm = () => ({
    name: "",
    email: "",
    phoneNo: "",
    alternatePhoneNo: "",
    year: "",
    make: "",
    model: "",
    partRequired: "",
    partDescription: "",
    vinNo: "",
    partNo: "",
    warranty: "",
    warrantyField: "",
    brand: "",
    salesAgent: "",
    leadOrigin: "",
    leadNo: "",
    leadStatus: "",
    comments: "$ with programming and 1 year",
  });

  const [form, setForm] = useState(createEmptyForm);
  const [errors, setErrors] = useState({});
  const [submitting, setSubmitting] = useState(false);
  const [toast, setToast] = useState("");
  const toastTimeoutRef = useRef(null);
  const [showLeads, setShowLeads] = useState(false);
  const [showAllLeads, setShowAllLeads] = useState(false);
  const [copySuccess, setCopySuccess] = useState(false);
  const [leads, setLeads] = useState([]);
  const [loadingLeads, setLoadingLeads] = useState(false);
  const [searchInput, setSearchInput] = useState("");
  const [appliedQuery, setAppliedQuery] = useState("");
  const [salesAgents, setSalesAgents] = useState([]);
  const [loadingAgents, setLoadingAgents] = useState(false);
  const [parts, setParts] = useState([]);
  const [editingLeadId, setEditingLeadId] = useState(null);
  const [dateFilter, setDateFilter] = useState(() => {
    // Initialize with today (Dallas timezone)
    const todayDallas = moment.tz("America/Chicago").startOf("day");
    const todayEndDallas = moment.tz("America/Chicago").endOf("day");
    return {
      start: todayDallas.utc().toISOString(),
      end: todayEndDallas.utc().toISOString(),
    };
  });
  const [showStatusModal, setShowStatusModal] = useState(false);
  const [selectedQuickStatus, setSelectedQuickStatus] = useState("");
  const [gmailLabelTargets, setGmailLabelTargets] = useState([]);

  const requiredFields = [
    "name",
    "email",
    "phoneNo",
    "partRequired",
    "year",
    "make",
    "model",
    "partDescription",
    "vinNo",
    "warranty",
    "warrantyField",
    "brand",
    "salesAgent",
    "leadOrigin",
    "leadNo",
  ];

  const validate = () => {
    const e = {};
    requiredFields.forEach((k) => {
      // Allow legacy leads without leadNo to be edited
      if (k === "leadNo" && editingLeadId && !form.leadNo) {
        return;
      }
      if (!String(form[k] || "").trim()) e[k] = "Required";
    });
    // Special case: Other Details (comments) – must be filled, not placeholder, and money formatted
    const defaultComments = "$ with programming and 1 year";
    const commentsValue = String(form.comments || "").trim();
    if (!commentsValue || commentsValue === defaultComments) {
      e.comments = "Required";
    } else {
      // Ensure Other Details starts with `$` followed by a valid number like 300 or 300.14
      const moneyPattern = /^\$\s*\d+(\.\d{0,2})?(\b|[^0-9])/;
      if (!moneyPattern.test(commentsValue)) {
        e.comments = "Enter amount after $ like $300 or $300.14";
      }
    }
    // Validate email format
    if (form.email && !/^[\w-.]+@([\w-]+\.)+[\w-]{2,4}$/.test(form.email.trim())) {
      e.email = "Enter a valid email address";
    }
    setErrors(e);
    return Object.keys(e).length === 0;
  };

  const setField = (key) => (e) => {
    setForm((prev) => ({
      ...prev,
      [key]: e.target.value,
    }));
    if (errors[key]) {
      setErrors((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
    }
  };

  const syncGmailLabels = async ({ status, salesAgent }) => {
    const labelStatus = String(status || "").trim();
    const labelAgent = String(salesAgent || "").trim();
    const labels = [labelStatus, labelAgent].filter(Boolean);
    if (labels.length === 0) return;

    const idCandidates = [
      ...gmailLabelTargets,
      prefill?.gmailMessageId,
      prefill?.gmailDbId,
    ].filter(Boolean);
    if (idCandidates.length === 0) return;

    for (const msgId of idCandidates) {
      try {
        await API.patch(`/gmail/messages/${msgId}/labels`, { labels });
        break;
      } catch (gmailErr) {
        console.error("Failed to sync Gmail labels for", msgId, gmailErr);
      }
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();

    // Validation failed – show a visible error toast
    if (!validate()) {
      if (toastTimeoutRef.current) {
        clearTimeout(toastTimeoutRef.current);
      }
      setToast("Please fix the highlighted fields before saving.");
      toastTimeoutRef.current = setTimeout(() => {
        setToast("");
        toastTimeoutRef.current = null;
      }, 5000);
      return;
    }

    try {
      setSubmitting(true);
      setToast("");
      
      // Clear any existing timeout
      if (toastTimeoutRef.current) {
        clearTimeout(toastTimeoutRef.current);
      }
      
      const payload = { ...form };
      console.log("Submitting lead:", editingLeadId ? "UPDATE" : "CREATE", payload);
      
      // Create or update depending on editingLeadId
      let response;
      if (editingLeadId) {
        response = await API.put(`/lead-notes/${editingLeadId}`, payload);
        setToast("Lead updated successfully.");
      } else {
        response = await API.post("/lead-notes", payload);
        setToast("Lead note saved successfully.");
      }
      
      console.log("Lead saved successfully:", response.data);
      await syncGmailLabels({
        status: payload.leadStatus,
        salesAgent: payload.salesAgent,
      });
      
      // Auto-hide success toast after 5 seconds
      toastTimeoutRef.current = setTimeout(() => {
        setToast("");
        toastTimeoutRef.current = null;
      }, 5000);
      
      setForm(createEmptyForm());
      setEditingLeadId(null);
      setSelectedQuickStatus("");
      setGmailLabelTargets([]);
      if (showLeads || showAllLeads) {
        fetchLeads(dateFilter);
      }
    } catch (err) {
      console.error("Error saving lead note:", err);
      console.error("Error details:", err.response?.data);
      const message =
        err?.response?.data?.message || "Failed to save lead note.";
      setToast(message);
      
      // Clear any existing timeout
      if (toastTimeoutRef.current) {
        clearTimeout(toastTimeoutRef.current);
      }
      
      // Auto-hide error toast after 5 seconds as well
      toastTimeoutRef.current = setTimeout(() => {
        setToast("");
        toastTimeoutRef.current = null;
      }, 5000);
    } finally {
      setSubmitting(false);
    }
  };

  const fetchLeads = async (filter = dateFilter) => {
    try {
      setLoadingLeads(true);
      const params = {};
      if (filter?.start && filter?.end) {
        params.start = filter.start;
        params.end = filter.end;
      }
      // Always fetch all leads for the date range; frontend will handle "My" vs "All" filtering
      const { data } = await API.get("/lead-notes/all", { params });
      setLeads(Array.isArray(data) ? data : []);
    } catch (err) {
      console.error("Error fetching lead notes:", err);
    } finally {
      setLoadingLeads(false);
    }
  };

  // Whenever both "Show My Leads" and "Show All Leads" are off (form visible),
  // ensure the form is reset to an empty state *only when not editing*.
  useEffect(() => {
    if (!showLeads && !showAllLeads && !editingLeadId) {
      setForm(createEmptyForm());
      setEditingLeadId(null);
      setSelectedQuickStatus("");
      setGmailLabelTargets([]);
      setErrors({});
      // Do not clear toast here so success messages can still be seen
    }
  }, [showLeads, showAllLeads, editingLeadId]);

  const handleFilterChange = (filter) => {
    // UnifiedDatePicker sends { start, end } as UTC ISO strings
    const newFilter = {
      start: filter.start,
      end: filter.end,
    };
    setDateFilter(newFilter);
    if (showLeads || showAllLeads) {
      fetchLeads(newFilter);
    }
  };

  useEffect(() => {
    if (showLeads || showAllLeads) {
      fetchLeads(dateFilter);
    }
  }, [showLeads, showAllLeads, dateFilter]);

  // When embedded inside the Leads page, allow external prefill data
  // (e.g. from a claimed Gmail lead) to populate the form and show the form view.
  useEffect(() => {
    if (!embedded || !prefill) return;

    setShowLeads(false);
    setShowAllLeads(false);
    setEditingLeadId(null);
    setGmailLabelTargets([prefill?.gmailMessageId, prefill?.gmailDbId].filter(Boolean));
    setSelectedQuickStatus(prefill?.leadStatus || "");

    const DEFAULT_COMMENTS = "$ with programming and 1 year";
    const hasPrefillComments =
      typeof prefill.comments === "string" && prefill.comments.trim() !== "";

    setForm((prev) => ({
      ...prev,
      name: prefill.name ?? prev.name ?? "",
      email:
        (typeof prefill.email === "string" && prefill.email.trim()) ||
        prev.email ||
        "",
      phoneNo: prefill.phoneNo ?? prev.phoneNo ?? "",
      alternatePhoneNo: prefill.alternatePhoneNo ?? prev.alternatePhoneNo ?? "",
      year: prefill.year ?? prev.year ?? "",
      make: prefill.make ?? prev.make ?? "",
      model: prefill.model ?? prev.model ?? "",
      partRequired: prefill.partRequired ?? prev.partRequired ?? "",
      partDescription:
        prefill.partDescription ?? prev.partDescription ?? "",
      vinNo: prefill.vinNo ?? prev.vinNo ?? "",
      partNo: prefill.partNo ?? prev.partNo ?? "",
      warranty: prefill.warranty ?? prev.warranty ?? "",
      warrantyField: prefill.warrantyField ?? prev.warrantyField ?? "",
      comments: hasPrefillComments
        ? prefill.comments
        : (prev.comments && prev.comments !== DEFAULT_COMMENTS
            ? prev.comments
            : DEFAULT_COMMENTS),
    }));

    setErrors({});
  }, [embedded, prefill]);

  // Fetch sales agents for dropdown
  useEffect(() => {
    const fetchSalesAgents = async () => {
      try {
        setLoadingAgents(true);
        const { data } = await API.get("/lead-notes/sales-agents");
        setSalesAgents(Array.isArray(data) ? data : []);
      } catch (err) {
        console.error("Error fetching sales agents:", err);
        setSalesAgents([]);
      } finally {
        setLoadingAgents(false);
      }
    };
    fetchSalesAgents();
  }, []);

  // Fetch parts for Part Required dropdown
  useEffect(() => {
    const fetchParts = async () => {
      try {
        const res = await API.get("/parts");
        setParts(Array.isArray(res.data) ? res.data : []);
      } catch (err) {
        console.error("Error fetching parts:", err);
        setParts([]);
      }
    };
    fetchParts();
  }, []);

  // Build options list for AgentDropdown (same style as DisputedOrders)
  const agentOptions = useMemo(() => {
    const names = salesAgents.map((a) => a.firstName).filter(Boolean);
    return ["Select", ...Array.from(new Set(names))];
  }, [salesAgents]);

  // Normalize firstName for edge cases (e.g., Dipshika vs Dipsikha)
  const normalizeFirstName = (name) => {
    if (!name) return "";
    const trimmed = String(name).trim();
    const lower = trimmed.toLowerCase();
    if (lower === "dipshika" || lower === "dipsikha") return "Dipsikha";
    return trimmed;
  };

  // Compute which agent names belong to the logged-in user (for "My Leads")
  const myAgentNames = useMemo(() => {
    const baseRaw = (firstName || "").trim();
    if (!baseRaw) return [];
    const base = normalizeFirstName(baseRaw);
    if (!base) return [];
    const names = [base];
    const mapped = AGENT_BRAND_MAPPING[base];
    if (mapped && !names.includes(mapped)) {
      names.push(mapped);
    }
    return names;
  }, [firstName]);

  // Base leads depending on whether we're showing "My Leads" or "All Leads"
  const baseLeads = useMemo(() => {
    if (!Array.isArray(leads) || leads.length === 0) return [];
    if (showAllLeads) return leads;

    if (showLeads && myAgentNames.length > 0) {
      const allowed = new Set(myAgentNames.map((n) => n.toLowerCase()));
      return leads.filter((lead) =>
        allowed.has((lead.salesAgent || "").toLowerCase())
      );
    }

    return leads;
  }, [leads, showAllLeads, showLeads, myAgentNames]);

  // Filter leads by search query (applied to baseLeads)
  const filteredLeads = useMemo(() => {
    if (!appliedQuery.trim()) return baseLeads;
    const query = appliedQuery.trim().toLowerCase();
    return baseLeads.filter((lead) => {
      const searchableText = [
        lead.name,
        lead.email,
        lead.year,
        lead.make,
        lead.model,
        lead.partRequired,
        lead.partDescription,
        lead.vinNo,
        lead.partNo,
        lead.warranty,
        lead.warrantyField,
        lead.brand,
        lead.salesAgent,
        lead.comments,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return searchableText.includes(query);
    });
  }, [baseLeads, appliedQuery]);

  // Status & origin summaries for Voicemail / Quoted / Invalid / Sale and Chat / Call / Lead
  const statusSummary = useMemo(() => {
    const totals = {
      Voicemail: 0,
      Quoted: 0,
      Invalid: 0,
      Sale: 0,
    };
    const originTotals = {
      Chat: 0,
      Call: 0,
      Lead: 0,
    };
    const byAgent = {};

    baseLeads.forEach((lead) => {
      // --- Status buckets ---
      const rawStatus = (lead.leadStatus || "").toLowerCase().trim();
      let key = null;
      if (rawStatus === "voicemail" || rawStatus === "voice mail") key = "Voicemail";
      else if (rawStatus === "quoted" || rawStatus === "quote") key = "Quoted";
      else if (rawStatus === "invalid") key = "Invalid";
      else if (rawStatus === "sale" || rawStatus === "sold") key = "Sale";

      const agent = lead.salesAgent || "Unknown";
      if (!byAgent[agent]) {
        byAgent[agent] = {
          agent,
          Voicemail: 0,
          Quoted: 0,
          Invalid: 0,
          Sale: 0,
          Chat: 0,
          Call: 0,
          Lead: 0,
        };
      }

      if (key) {
        totals[key] += 1;
        byAgent[agent][key] += 1;
      }

      // --- Lead Origin buckets ---
      const rawOrigin = (lead.leadOrigin || "").toLowerCase().trim();
      let originKey = null;
      if (rawOrigin === "chat") originKey = "Chat";
      else if (rawOrigin === "call") originKey = "Call";
      else if (rawOrigin === "lead") originKey = "Lead";

      if (originKey) {
        originTotals[originKey] += 1;
        byAgent[agent][originKey] += 1;
      }
    });

    return { totals, originTotals, byAgent };
  }, [baseLeads]);

  // Copy form data to clipboard
  const handleCopy = async () => {
    const formatValue = (value) => (value && value.trim() ? value.trim() : "");
    
    const warrantyDisplay = form.warranty && form.warrantyField
      ? `${form.warranty} ${form.warrantyField}`
      : form.warranty || "";
    
    const mainLines = [
      `Name: ${formatValue(form.name)}`,
      `Email: ${formatValue(form.email)}`,
      `Phone: ${formatValue(form.phoneNo)}`,
      `Alternate phone no: ${formatValue(form.alternatePhoneNo)}`,
      `Part required: ${formatValue(form.partRequired)}`,
      `Year: ${formatValue(form.year)}`,
      `Make: ${formatValue(form.make)}`,
      `Model: ${formatValue(form.model)}`,
      `Part Description: ${formatValue(form.partDescription)}`,
      `Vin: ${formatValue(form.vinNo)}`,
      `Part no: ${formatValue(form.partNo)}`,
      `Warranty: ${warrantyDisplay}`,
    ];

    // Add a separator line at the end; you can color this blue after pasting
    const copyText = `${mainLines.join("\n")}\n\n==============================`;

    try {
      await navigator.clipboard.writeText(copyText);
      setCopySuccess(true);
      setTimeout(() => setCopySuccess(false), 2000);
    } catch (err) {
      console.error("Failed to copy:", err);
      // Fallback for older browsers
      const textArea = document.createElement("textarea");
      textArea.value = copyText;
      textArea.style.position = "fixed";
      textArea.style.opacity = "0";
      document.body.appendChild(textArea);
      textArea.select();
      try {
        document.execCommand("copy");
        setCopySuccess(true);
        setTimeout(() => setCopySuccess(false), 2000);
      } catch (fallbackErr) {
        console.error("Fallback copy failed:", fallbackErr);
      }
      document.body.removeChild(textArea);
    }
  };

  // Fetch next lead number for current user / selected brand (server-calculated)
  const fetchNextLeadNo = async (brand) => {
    if (!brand) return;
    try {
      const { data } = await API.get("/lead-notes/next-number", {
        params: { brand },
      });
      if (data?.leadNo) {
        setForm((prev) => ({
          ...prev,
          leadNo: data.leadNo, // Always update when brand changes (for new leads)
        }));
      }
    } catch (err) {
      console.error("Error fetching next lead number:", err);
    }
  };

  // Helper to save a lead with an optional status and optional redirect to AddOrder
  const saveLeadWithStatus = async (status, { redirectToOrder = false } = {}) => {
    // Validation & top-level error toast are handled by handleSubmit-style logic
    if (!validate()) {
      if (toastTimeoutRef.current) {
        clearTimeout(toastTimeoutRef.current);
      }
      setToast("Please fix the highlighted fields before saving.");
      toastTimeoutRef.current = setTimeout(() => {
        setToast("");
        toastTimeoutRef.current = null;
      }, 5000);
      return null;
    }

    try {
      setSubmitting(true);
      setToast("");

      if (toastTimeoutRef.current) {
        clearTimeout(toastTimeoutRef.current);
      }

      const payload = {
        ...form,
        ...(status ? { leadStatus: status } : {}),
      };

      let response;
      if (editingLeadId) {
        response = await API.put(`/lead-notes/${editingLeadId}`, payload);
      } else {
        response = await API.post("/lead-notes", payload);
      }

      const lead = response?.data || payload;

      await syncGmailLabels({
        status: payload.leadStatus,
        salesAgent: payload.salesAgent,
      });

      if (!redirectToOrder) {
        setToast(
          status
            ? `Lead saved as ${status}.`
            : editingLeadId
            ? "Lead updated successfully."
            : "Lead note saved successfully."
        );

        // Auto-hide toast after 5 seconds
        toastTimeoutRef.current = setTimeout(() => {
          setToast("");
          toastTimeoutRef.current = null;
        }, 5000);

        setForm(createEmptyForm());
        setEditingLeadId(null);
        setSelectedQuickStatus("");
        setGmailLabelTargets([]);
        if (showLeads || showAllLeads) {
          fetchLeads(dateFilter);
        }
      }

      return lead;
    } catch (err) {
      console.error("Error saving lead:", err);
      const message =
        err?.response?.data?.message || "Failed to save lead note.";
      setToast(message);

      if (toastTimeoutRef.current) {
        clearTimeout(toastTimeoutRef.current);
      }
      toastTimeoutRef.current = setTimeout(() => {
        setToast("");
        toastTimeoutRef.current = null;
      }, 5000);

      return null;
    } finally {
      setSubmitting(false);
    }
  };

  // Buttons for quick status changes without redirect
  const handleStatusSave = async (status) => {
    await saveLeadWithStatus(status, { redirectToOrder: false });
  };

  const handleGoWithSelectedStatus = async () => {
    const chosen = String(selectedQuickStatus || "").trim();
    if (!chosen) {
      setToast("Please choose a status first.");
      return;
    }
    if (chosen === "Sale") {
      await handleSale();
      return;
    }
    await handleStatusSave(chosen);
  };

  // Save lead and immediately start sale (prefill AddOrder)
  const handleSale = async () => {
    const lead = await saveLeadWithStatus("Sale", { redirectToOrder: true });
    if (!lead) return;

    try {
      // Persist leadDraft so AddOrder can prefill
      localStorage.setItem(
        "leadDraft",
        JSON.stringify({
          _id: lead._id,
          name: lead.name || form.name || "",
          email: lead.email || form.email || "",
          phoneNo: lead.phoneNo || form.phoneNo || "",
          alternatePhoneNo: lead.alternatePhoneNo || form.alternatePhoneNo || "",
          year: lead.year || form.year || "",
          make: lead.make || form.make || "",
          model: lead.model || form.model || "",
          partRequired: lead.partRequired || form.partRequired || "",
          partDescription: lead.partDescription || form.partDescription || "",
          vinNo: lead.vinNo || form.vinNo || "",
          partNo: lead.partNo || form.partNo || "",
          warranty: lead.warranty || form.warranty || "",
          warrantyField: lead.warrantyField || form.warrantyField || "days",
          brand: lead.brand || form.brand || "",
          salesAgent: lead.salesAgent || form.salesAgent || "",
          leadOrigin: lead.leadOrigin || form.leadOrigin || "",
          comments: lead.comments || form.comments || "",
        })
      );
    } catch (storageErr) {
      console.error("Failed to save leadDraft to localStorage:", storageErr);
    }

    // Switch active brand to the lead's brand so order is created under correct brand
    const leadBrand = lead.brand || form.brand;
    if (leadBrand) {
      try {
        setCurrentBrand(leadBrand);
      } catch (err) {
        console.error("Failed to update currentBrand from lead:", err);
      }
    }

    navigate("/add-order");
  };

  // Only allow Sales, Admin roles, or specific email
  const isAdmin = role === "Admin";
  const normalizedEmail = email?.toLowerCase();
  const isAuthorizedEmail =
    normalizedEmail === "50starsauto111@gmail.com" ||
    normalizedEmail === "50starsauto110@gmail.com";
  const isAuthorized = isSales || isAdmin || isAuthorizedEmail;
  
  if (!isAuthorized) {
    return (
      <div className={embedded ? "p-4 flex items-center justify-center" : "min-h-screen p-6 flex items-center justify-center"}>
        <div className="text-center">
          <h1 className="text-3xl font-bold text-red-400 mb-4">Access Denied</h1>
          <p className="text-white/70">
            This page is only accessible to Sales/Admin users, or authorized 50starsauto email users.
          </p>
          <p className="text-white/50 mt-2">Your current role: {role || "Not set"}</p>
          <p className="text-white/50">Your email: {email || "Not set"}</p>
        </div>
      </div>
    );
  }

  return (
    <div className={embedded ? "h-full" : "min-h-screen p-6"}>
      {/* Header */}
      <div className="mt-4 mx-4 mb-6 flex flex-col lg:flex-row items-start lg:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <h2 className={embedded ? "text-2xl font-semibold text-white underline decoration-1" : "text-3xl font-bold text-white underline decoration-1"}>
            Add Lead Notes
          </h2>
          <UnifiedDatePicker onFilterChange={handleFilterChange} />
        </div>
        <div className="flex items-center gap-3">
          <button
            onClick={() => {
              setShowAllLeads(false);
              setShowLeads((prev) => !prev);
            }}
            className="px-4 py-2 rounded-lg font-medium bg-[#04356d] hover:bg-[#3b89bf] text-white whitespace-nowrap"
          >
            {showLeads ? "Hide" : "Show"} My Leads
          </button>
          <button
            onClick={() => {
              setShowLeads(false);
              setShowAllLeads((prev) => !prev);
            }}
            className="px-4 py-2 rounded-lg font-medium bg-[#04356d] hover:bg-[#3b89bf] text-white whitespace-nowrap"
          >
            {showAllLeads ? "Hide" : "Show"} All Leads
          </button>
        </div>
      </div>

      {/* Content */}
      <div>
        {/* Form */}
        {!showLeads && !showAllLeads && (
          <form
            onSubmit={handleSubmit}
            className="bg-white/10 rounded-2xl p-5 border border-white/20 shadow-md backdrop-blur-md space-y-3 max-w-4xl"
          >
          <div className="flex items-center justify-between mb-2">
            <h3 className="text-lg font-semibold text-white">
              {editingLeadId ? "Edit Lead" : "New Lead"}
              {form.leadNo ? ` - ${form.leadNo}` : ""}
            </h3>
            <div className="flex items-center gap-2 flex-wrap justify-end">
              <button
                type="button"
                onClick={handleCopy}
                className={`px-3 py-1.5 rounded-lg text-sm font-medium transition ${
                  copySuccess
                    ? "bg-green-600 text-white"
                    : "bg-[#04356d] hover:bg-[#3b89bf] text-white"
                }`}
              >
                {copySuccess ? "✓ Copied!" : "Copy"}
              </button>
              <select
                value={selectedQuickStatus}
                onChange={(e) => {
                  setSelectedQuickStatus(e.target.value);
                  setForm((prev) => ({ ...prev, leadStatus: e.target.value }));
                }}
                className="px-2 py-1.5 rounded-lg text-xs font-semibold bg-white/10 border border-white/20 text-white outline-none"
              >
                <option value="" className="text-black">Select Status</option>
                {LEAD_STATUS_OPTIONS.map((status) => (
                  <option key={status} value={status} className="text-black">
                    {status}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={handleGoWithSelectedStatus}
                disabled={submitting || !selectedQuickStatus}
                className="px-3 py-1.5 rounded-lg text-sm font-semibold bg-[#2c5d81] hover:bg-blue-600 text-white disabled:opacity-60"
              >
                Go
              </button>
            </div>
          </div>
          <div className="w-full h-[3px] bg-[#5c8bc1] rounded-full mb-2" />
          <div className="space-y-2">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
              <div>
                <label className="block text-sm font-medium text-white mb-1">
                  Brand
                </label>
                <AgentDropdown
                  options={["Select", "50STARS", "PROLANE", "PROTP"]}
                  value={form.brand || "Select"}
                  onChange={async (val) => {
                    const brandValue = val === "Select" ? "" : val;
                    setForm((prev) => ({
                      ...prev,
                      brand: brandValue,
                      // Clear leadNo when brand is cleared
                      leadNo: brandValue ? prev.leadNo : "",
                    }));
                    if (errors.brand) {
                      setErrors((prev) => {
                        const next = { ...prev };
                        delete next.brand;
                        return next;
                      });
                    }
                    // Only auto-generate Lead No for new leads (not when editing)
                    if (brandValue && !editingLeadId) {
                      await fetchNextLeadNo(brandValue);
                    }
                  }}
                  placeholder="Select Brand"
                  className="w-full"
                />
                {errors.brand && (
                  <p className="mt-1 text-xs text-red-200">
                    {typeof errors.brand === "string" ? errors.brand : "Required"}
                  </p>
                )}
              </div>
              <div>
                <label className="block text-sm font-medium text-white mb-1">
                  Sales Agent
                </label>
                <AgentDropdown
                  options={agentOptions}
                  value={form.salesAgent || "Select"}
                  onChange={(val) => {
                    setForm((prev) => ({
                      ...prev,
                      salesAgent: val === "Select" ? "" : val,
                    }));
                    if (errors.salesAgent) {
                      setErrors((prev) => {
                        const next = { ...prev };
                        delete next.salesAgent;
                        return next;
                      });
                    }
                  }}
                  className="w-full"
                />
                {errors.salesAgent && (
                  <p className="mt-1 text-xs text-red-200">
                    {typeof errors.salesAgent === "string"
                      ? errors.salesAgent
                      : "Required"}
                  </p>
                )}
              </div>
              <div>
                <label className="block text-sm font-medium text-white mb-1">
                  Lead Origin *
                </label>
                <AgentDropdown
                  options={["Select", "Chat", "Call", "Lead"]}
                  value={form.leadOrigin || "Select"}
                  onChange={(val) => {
                    setForm((prev) => ({
                      ...prev,
                      leadOrigin: val === "Select" ? "" : val,
                    }));
                    if (errors.leadOrigin) {
                      setErrors((prev) => {
                        const next = { ...prev };
                        delete next.leadOrigin;
                        return next;
                      });
                    }
                  }}
                  placeholder="Select Lead Origin"
                  className="w-full"
                />
                {errors.leadOrigin && (
                  <p className="mt-1 text-xs text-red-200">
                    {typeof errors.leadOrigin === "string"
                      ? errors.leadOrigin
                      : "Required"}
                  </p>
                )}
              </div>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
              <InputField
                label="Name"
                value={form.name}
                onChange={setField("name")}
                error={errors.name}
              />
              <InputField
                label="Phone"
                value={form.phoneNo}
                onChange={setField("phoneNo")}
                error={errors.phoneNo}
              />
              <InputField
                label="Email"
                value={form.email}
                onChange={setField("email")}
                error={errors.email}
                type="email"
              />
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
              <InputField
                label="Alternate phone no"
                value={form.alternatePhoneNo}
                onChange={setField("alternatePhoneNo")}
                error={errors.alternatePhoneNo}
              />
            </div>
            <div className="grid grid-cols-3 gap-2">
              <InputField
                label="Year"
                value={form.year}
                onChange={setField("year")}
                error={errors.year}
              />
              <InputField
                label="Make"
                value={form.make}
                onChange={setField("make")}
                error={errors.make}
              />
              <InputField
                label="Model"
                value={form.model}
                onChange={setField("model")}
                error={errors.model}
              />
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
              <div>
                <label className="block text-sm font-medium text-white mb-1">
                  Part Required
                </label>
                <select
                  value={form.partRequired}
                  onChange={setField("partRequired")}
                  className={`w-full px-3 py-2 rounded-lg bg-white/10 border text-white outline-none focus:ring-2 focus:ring-white/30 ${
                    errors.partRequired ? "border-red-400" : "border-white/20"
                  }`}
                >
                  <option value="">Select Part Required</option>
                  {parts.map((p) => (
                    <option key={p._id} value={p.name} className="text-black">
                      {p.name}
                    </option>
                  ))}
                </select>
                {errors.partRequired && (
                  <p className="mt-1 text-xs text-red-200">
                    {typeof errors.partRequired === "string"
                      ? errors.partRequired
                      : "Required"}
                  </p>
                )}
              </div>
              <InputField
                label="Part Description"
                value={form.partDescription}
                onChange={setField("partDescription")}
                error={errors.partDescription}
              />
            </div>
            <div className="grid grid-cols-1 md:grid-cols-4 gap-2">
              <InputField
                label="VIN No"
                value={form.vinNo}
                onChange={setField("vinNo")}
                error={errors.vinNo}
              />
              <InputField
                label="Part No"
                value={form.partNo}
                onChange={setField("partNo")}
              />
              <InputField
                label="Warranty"
                type="number"
                value={form.warranty}
                onChange={setField("warranty")}
                error={errors.warranty}
              />
              <div>
                <label className="block text-sm font-medium text-white mb-1">
                  Warranty Units
                </label>
                <select
                  value={form.warrantyField}
                  onChange={setField("warrantyField")}
                  className={`w-full px-3 py-2 rounded-lg bg-white/10 border text-white outline-none focus:ring-2 focus:ring-white/30 ${
                    errors.warrantyField ? "border-red-400" : "border-white/20"
                  }`}
                >
                  <option value="" className="text-black">
                    Select Warranty Units
                  </option>
                  <option value="days" className="text-black">
                    {Number(form.warranty) === 1 ? "Day" : "Day(s)"}
                  </option>
                  <option value="months" className="text-black">
                    {Number(form.warranty) === 1 ? "Month" : "Month(s)"}
                  </option>
                  <option value="years" className="text-black">
                    {Number(form.warranty) === 1 ? "Year" : "Year(s)"}
                  </option>
                </select>
                {errors.warrantyField && (
                  <p className="mt-1 text-xs text-red-200">
                    {typeof errors.warrantyField === "string"
                      ? errors.warrantyField
                      : "Required"}
                  </p>
                )}
              </div>
            </div>
            <div>
              <label className="block text-sm font-medium text-white mb-1">
                Other Details
              </label>
              <textarea
                value={form.comments}
                onChange={setField("comments")}
                rows={8}
                className={`w-full px-3 py-3 rounded-lg bg-white/10 border border-white/20 text-white outline-none focus:ring-2 focus:ring-white/30 ${
                  errors.comments ? "border-red-400" : "border-white/20"
                }`}
                style={{ caretColor: "#ffff00" }}
              />
              {errors.comments && (
                <p className="mt-1 text-xs text-red-200">
                  {typeof errors.comments === "string"
                    ? errors.comments
                    : "Required"}
                </p>
              )}
            </div>
          </div>

          {toast && (
            <p className="mt-2 text-sm text-yellow-200 bg-yellow-900/30 border border-yellow-700/40 rounded-md px-3 py-2">
              {toast}
            </p>
          )}
        </form>
        )}

        {/* Leads list */}
        {(showLeads || showAllLeads) && (
          <div className="bg-white/10 rounded-2xl p-5 border border-white/20 shadow-md backdrop-blur-md">
              <div className="mb-3 flex items-center justify-between gap-3">
                <h3 className="text-lg font-semibold text-white">
                  {showAllLeads ? "All Leads" : "My Leads"}
                </h3>
                <button
                  type="button"
                  onClick={() => setShowStatusModal(true)}
                  disabled={baseLeads.length === 0}
                  className="inline-flex items-center gap-2 rounded-lg px-3 py-2 bg-[#1f4c74] hover:bg-[#215784] text-white border border-white/15 disabled:opacity-40 disabled:cursor-not-allowed"
                  title="View lead status totals"
                >
                  <FaEye className="text-sm" />
                  <span className="text-xs font-medium">Totals</span>
                </button>
              </div>
              {loadingLeads ? (
                <div className="p-4 text-white/80 text-center">
                  ⏳ Loading leads...
                </div>
              ) : filteredLeads.length === 0 ? (
                <div className="p-4 text-white/80 text-center">
                  {appliedQuery ? "No leads found matching your search." : "No leads found."}
                </div>
              ) : (
                <div className="max-h-[70vh] overflow-y-auto rounded-xl ring-1 ring-white/10">
                  <table className="min-w-full bg-black/20 text-white text-sm">
                    <thead className="sticky top-0 bg-[#5c8bc1] text-black z-10">
                      <tr>
                        <th className="p-2 text-left border-r border-white/20">
                          Date
                        </th>
                        <th className="p-2 text-left border-r border-white/20">
                          Lead Number
                        </th>
                        <th className="p-2 text-left border-r border-white/20">
                          Sales Agent
                        </th>
                        <th className="p-2 text-left border-r border-white/20">
                          Name Email Phone
                        </th>
                        <th className="p-2 text-left border-r border-white/20">
                          Part Info
                        </th>
                        <th className="p-2 text-left border-r border-white/20">
                          Part Required
                        </th>
                        <th className="p-2 text-left border-r border-white/20">
                          Comments
                        </th>
                        <th className="p-2 text-left border-r border-white/20">
                          Status
                        </th>
                        {showLeads && !showAllLeads && (
                          <th className="p-2 text-left">
                            Action
                          </th>
                        )}
                      </tr>
                    </thead>
                    <tbody>
                      {filteredLeads.map((lead) => (
                        <tr
                          key={lead._id}
                          className="even:bg-white/5 odd:bg-white/10"
                        >
                          <td className="p-2 border-r border-white/15 whitespace-nowrap">
                            {(lead.leadDate || lead.createdAt)
                              ? formatInTimeZone(
                                  new Date(lead.leadDate || lead.createdAt),
                                  "America/Chicago",
                                  "do MMM, yyyy"
                                )
                              : "—"}
                          </td>
                          <td className="p-2 border-r border-white/15 whitespace-nowrap">
                            {lead.leadNo || "—"}
                          </td>
                          <td className="p-2 border-r border-white/15 whitespace-nowrap">
                            {lead.salesAgent || "—"}
                          </td>
                          <td className="p-2 border-r border-white/15">
                            {lead.name && (
                              <div className="whitespace-nowrap">
                                <span className="font-semibold">Name:</span>{" "}
                                {lead.name}
                              </div>
                            )}
                            {lead.email && (
                              <div className="whitespace-nowrap">
                                <span className="font-semibold">Email:</span>{" "}
                                {lead.email}
                              </div>
                            )}
                            {lead.phoneNo && (
                              <div className="whitespace-nowrap">
                                <span className="font-semibold">Ph:</span>{" "}
                                {lead.phoneNo}
                              </div>
                            )}
                            {lead.alternatePhoneNo && (
                              <div className="whitespace-nowrap">
                                <span className="font-semibold">Alt ph:</span>{" "}
                                {lead.alternatePhoneNo}
                              </div>
                            )}
                            {!lead.name &&
                              !lead.email &&
                              !lead.phoneNo &&
                              !lead.alternatePhoneNo &&
                              "—"}
                          </td>
                          <td className="p-2 border-r border-white/15">
                            {[lead.year, lead.make, lead.model].some(Boolean) && (
                              <div className="whitespace-nowrap">
                                <span className="font-semibold">Year/Make/Model:</span>{" "}
                                {[lead.year, lead.make, lead.model]
                                  .filter(Boolean)
                                  .join(" ")}
                              </div>
                            )}
                            {lead.vinNo && (
                              <div className="whitespace-nowrap">
                                <span className="font-semibold">VIN:</span>{" "}
                                {lead.vinNo}
                              </div>
                            )}
                            {lead.warranty && (
                              <div className="whitespace-nowrap">
                                <span className="font-semibold">Warranty:</span>{" "}
                                {lead.warranty} {lead.warrantyField || ""}
                              </div>
                            )}
                            {![
                              lead.year,
                              lead.make,
                              lead.model,
                              lead.vinNo,
                              lead.warranty,
                            ].some(Boolean) && "—"}
                          </td>
                          <td className="p-2 border-r border-white/15">
                            {lead.partRequired && (
                              <div className="whitespace-nowrap">
                                <span className="font-semibold">Part Required:</span>{" "}
                                {lead.partRequired}
                              </div>
                            )}
                            {lead.partDescription && (
                              <div>
                                <span className="font-semibold">Description:</span>{" "}
                                {lead.partDescription}
                              </div>
                            )}
                            {!lead.partRequired && !lead.partDescription && "—"}
                          </td>
                          <td className="p-2 border-r border-white/15">
                            {lead.comments || "—"}
                          </td>
                          <td className="p-2 border-r border-white/15 whitespace-nowrap">
                            {lead.leadStatus || "—"}
                          </td>
                          {showLeads && !showAllLeads && (
                            <td className="p-2">
                              <button
                                type="button"
                                onClick={() => {
                                  const leadId = lead._id || null;
                                  console.log("Editing lead:", leadId, lead);
                                  setEditingLeadId(leadId);
                                  setForm({
                                    name: lead.name || "",
                                    email: lead.email || "",
                                    phoneNo: lead.phoneNo || "",
                                    alternatePhoneNo: lead.alternatePhoneNo || "",
                                    year: lead.year || "",
                                    make: lead.make || "",
                                    model: lead.model || "",
                                    partRequired: lead.partRequired || "",
                                    partDescription: lead.partDescription || "",
                                    vinNo: lead.vinNo || "",
                                    partNo: lead.partNo || "",
                                    warranty: lead.warranty || "",
                                    warrantyField: lead.warrantyField || "days",
                                    brand: lead.brand || "",
                                    salesAgent: lead.salesAgent || "",
                                    leadOrigin: lead.leadOrigin || "",
                                    leadNo: lead.leadNo || "",
                                    leadStatus: lead.leadStatus || "",
                                    comments:
                                      lead.comments ||
                                      "$ with programming and 1 year",
                                  });
                                  setSelectedQuickStatus(lead.leadStatus || "");
                                  setGmailLabelTargets([lead.gmailMessageId, lead.gmailDbId].filter(Boolean));
                                  // Show form for editing
                                  setShowLeads(false);
                                  setShowAllLeads(false);
                                  setErrors({});
                                  console.log(
                                    "Form set for editing, editingLeadId:",
                                    leadId
                                  );
                                }}
                                className="px-3 py-1 rounded-lg text-xs font-semibold bg-yellow-500 hover:bg-yellow-400 text-black shadow-sm"
                              >
                                Edit
                              </button>
                            </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
          </div>
        )}
      </div>
      {showStatusModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60"
          onMouseDown={() => setShowStatusModal(false)}
        >
          <div
            className={
              showAllLeads
                ? "w-[96%] max-w-5xl rounded-xl bg-[#0f1b2a] border border-white/15 p-5 text-white shadow-xl mt-[-40px] ml-[76px]"
                : "w-[92%] max-w-xl rounded-xl bg-[#0f1b2a] border border-white/15 p-5 text-white shadow-xl ml-[76px]"
            }
            onMouseDown={(e) => e.stopPropagation()}
          >
            <div className="mb-3">
              <h3 className="text-lg font-semibold">
                {showAllLeads ? "Lead Status Totals — All Leads" : "Lead Status Totals — My Leads"}
              </h3>
              {dateFilter?.start && dateFilter?.end && (
                <p className="text-xs text-white/70 mt-1">
                  Range:{" "}
                  {formatInTimeZone(new Date(dateFilter.start), "America/Chicago", "MMM d, yyyy")}{" "}
                  –{" "}
                  {formatInTimeZone(new Date(dateFilter.end), "America/Chicago", "MMM d, yyyy")}
                </p>
              )}
            </div>

            {baseLeads.length === 0 ? (
              <p className="text-sm text-white/70">No leads in the selected date range.</p>
            ) : showAllLeads ? (
              <div className="overflow-x-auto">
                <table className="w-full text-sm rounded-lg overflow-hidden">
                  <thead>
                    <tr className="bg-white/10">
                      <th className="text-left px-3 py-2 border-r border-white/20">
                        Sales Agent
                      </th>
                      <th className="text-right px-3 py-2 border-r border-white/20">
                        Chat
                      </th>
                      <th className="text-right px-3 py-2 border-r border-white/20">
                        Lead
                      </th>
                      <th className="text-right px-3 py-2 border-r border-white/20">
                        Call
                      </th>
                      <th className="text-right px-3 py-2 border-r border-white/20">
                        Total CLC
                      </th>
                      <th className="text-right px-3 py-2 border-r border-white/20">
                        Voicemail
                      </th>
                      <th className="text-right px-3 py-2 border-r border-white/20">
                        Quoted
                      </th>
                      <th className="text-right px-3 py-2 border-r border-white/20">
                        Invalid
                      </th>
                      <th className="text-right px-3 py-2 border-r border-white/20">
                        Sale
                      </th>
                      <th className="text-right px-3 py-2">
                        Total Status
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {Object.values(statusSummary.byAgent)
                      .sort((a, b) => a.agent.localeCompare(b.agent))
                      .map((row) => {
                        const originTotal = row.Chat + row.Lead + row.Call;
                        const statusTotal =
                          row.Voicemail + row.Quoted + row.Invalid + row.Sale;
                        return (
                          <tr key={row.agent} className="even:bg-white/5 odd:bg-white/0">
                            <td className="px-3 py-2 border-r border-white/10">
                              {row.agent}
                            </td>
                            <td className="px-3 py-2 text-right border-r border-white/10">
                              {row.Chat}
                            </td>
                            <td className="px-3 py-2 text-right border-r border-white/10">
                              {row.Lead}
                            </td>
                            <td className="px-3 py-2 text-right border-r border-white/10">
                              {row.Call}
                            </td>
                            <td className="px-3 py-2 text-right border-r border-white/10">
                              {originTotal}
                            </td>
                            <td className="px-3 py-2 text-right border-r border-white/10">
                              {row.Voicemail}
                            </td>
                            <td className="px-3 py-2 text-right border-r border-white/10">
                              {row.Quoted}
                            </td>
                            <td className="px-3 py-2 text-right border-r border-white/10">
                              {row.Invalid}
                            </td>
                            <td className="px-3 py-2 text-right border-r border-white/10">
                              {row.Sale}
                            </td>
                            <td className="px-3 py-2 text-right">
                              {statusTotal}
                            </td>
                          </tr>
                        );
                      })}
                    <tr className="bg-white/10">
                      <td className="px-3 py-2 font-semibold border-r border-white/20">
                        Total
                      </td>
                      <td className="px-3 py-2 text-right font-semibold border-r border-white/20">
                        {statusSummary.originTotals.Chat}
                      </td>
                      <td className="px-3 py-2 text-right font-semibold border-r border-white/20">
                        {statusSummary.originTotals.Lead}
                      </td>
                      <td className="px-3 py-2 text-right font-semibold border-r border-white/20">
                        {statusSummary.originTotals.Call}
                      </td>
                      <td className="px-3 py-2 text-right font-semibold border-r border-white/20">
                        {statusSummary.originTotals.Chat +
                          statusSummary.originTotals.Lead +
                          statusSummary.originTotals.Call}
                      </td>
                      <td className="px-3 py-2 text-right font-semibold border-r border-white/20">
                        {statusSummary.totals.Voicemail}
                      </td>
                      <td className="px-3 py-2 text-right font-semibold border-r border-white/20">
                        {statusSummary.totals.Quoted}
                      </td>
                      <td className="px-3 py-2 text-right font-semibold border-r border-white/20">
                        {statusSummary.totals.Invalid}
                      </td>
                      <td className="px-3 py-2 text-right font-semibold border-r border-white/20">
                        {statusSummary.totals.Sale}
                      </td>
                      <td className="px-3 py-2 text-right font-semibold">
                        {statusSummary.totals.Voicemail +
                          statusSummary.totals.Quoted +
                          statusSummary.totals.Invalid +
                          statusSummary.totals.Sale}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm rounded-lg overflow-hidden">
                  <thead>
                    <tr className="bg-white/10">
                      <th className="text-left px-3 py-2 border-r border-white/20">
                        Status
                      </th>
                      <th className="text-right px-3 py-2">Count</th>
                    </tr>
                  </thead>
                  <tbody>
                    {["Voicemail", "Quoted", "Invalid", "Sale"].map((key) => (
                      <tr key={key} className="even:bg-white/5 odd:bg-white/0">
                        <td className="px-3 py-2 border-r border-white/10">
                          {key}
                        </td>
                        <td className="px-3 py-2 text-right font-semibold">
                          {statusSummary.totals[key]}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <div className="mt-4">
                  <h4 className="text-sm font-semibold mb-2">Lead Origin</h4>
                  <table className="w-full text-sm rounded-lg overflow-hidden">
                    <thead>
                      <tr className="bg-white/10">
                        <th className="text-left px-3 py-2 border-r border-white/20">
                          Origin
                        </th>
                        <th className="text-right px-3 py-2">Count</th>
                      </tr>
                    </thead>
                    <tbody>
                      {["Chat", "Lead", "Call"].map((origin) => (
                        <tr key={origin} className="even:bg-white/5 odd:bg-white/0">
                          <td className="px-3 py-2 border-r border-white/10">
                            {origin}
                          </td>
                          <td className="px-3 py-2 text-right font-semibold">
                            {statusSummary.originTotals[origin]}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            <div className="mt-4 flex items-center justify-end">
              <button
                onClick={() => setShowStatusModal(false)}
                className="px-4 py-2 rounded bg-[#2c5d81] hover:bg-blue-700"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

function InputField({ label, value, onChange, error, type = "text" }) {
  return (
    <div>
      <label className="block text-sm font-medium text-white mb-1">
        {label}
      </label>
      <input
        type={type}
        value={value}
        onChange={onChange}
        className={`w-full px-3 py-2 rounded-lg bg-white/10 border text-white outline-none focus:ring-2 focus:ring-white/30 ${
          error ? "border-red-400" : "border-white/20"
        }`}
      />
      {error && (
        <p className="mt-1 text-xs text-red-200">
          {typeof error === "string" ? error : "Required"}
        </p>
      )}
    </div>
  );
}

export default AddLeadNotes;

