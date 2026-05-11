(function app() {
  const FALLBACK_LOCATION = [16.5062, 80.6480];
  const ROLE_HOME = {
    donor: "donor",
    receiver: "receiver",
    admin: "admin"
  };
  const RAG_KNOWLEDGE_BASE = [
    {
      id: "urgent_cooked_meals",
      foodTypes: ["Meals", "Rice and curry"],
      urgencies: ["High"],
      tags: ["urgent", "shelter", "hostel", "community", "night", "same day"],
      guidance: "cooked meals are strongest for immediate community feeding"
    },
    {
      id: "household_groceries",
      foodTypes: ["Packed groceries"],
      preferences: ["Groceries", "Any"],
      tags: ["family", "low income", "ration", "household", "weekly"],
      guidance: "packed groceries are better for multi-day household support"
    },
    {
      id: "quick_bakery",
      foodTypes: ["Bakery items"],
      preferences: ["Bakery", "Any"],
      tags: ["children", "school", "snack", "breakfast", "quick"],
      guidance: "bakery items work well for fast snack or breakfast distribution"
    },
    {
      id: "dairy_check",
      foodTypes: ["Dairy"],
      tags: ["children", "elderly", "milk", "curd", "cold"],
      guidance: "dairy should be assigned only when storage and dietary fit are clear"
    },
    {
      id: "delivery_gap",
      deliveries: ["Needed"],
      tags: ["delivery", "far", "volunteer", "transport", "pickup"],
      guidance: "delivery support increases priority when pickup is difficult"
    },
    {
      id: "nearby_pickup",
      maxDistance: 5,
      tags: ["near", "nearby", "local", "pickup"],
      guidance: "nearby donations reduce delay and make pickup more reliable"
    },
    {
      id: "large_group_fit",
      minBeneficiaries: 40,
      tags: ["large", "camp", "event", "many", "crowd"],
      guidance: "larger batches should be matched to receivers serving bigger groups"
    },
    {
      id: "safe_handling",
      safetyStatuses: ["Packed", "Refrigerated"],
      tags: ["packed", "sealed", "cold", "storage", "safe"],
      guidance: "clear handling details improve safe redistribution confidence"
    }
  ];

  let donations = [];
  let currentUser = null;
  let currentProfile = null;
  let map;
  let receiverMarker;
  let radiusCircle;
  let donorLayer;
  let unsubscribe;
  let receiverLocation = FALLBACK_LOCATION;

  const firebaseState = window.surplusServeFirebase || {};
  const db = firebaseState.db || null;
  const auth = firebaseState.auth || null;

  document.addEventListener("DOMContentLoaded", init);

  function init() {
    bindAuthForms();
    bindNavigation();
    bindDonationForm();
    bindActions();
    watchAuthState();
  }

  function bindAuthForms() {
    document.getElementById("showLogin").addEventListener("click", () => setAuthMode("login"));
    document.getElementById("showSignup").addEventListener("click", () => setAuthMode("signup"));

    document.getElementById("loginForm").addEventListener("submit", async (event) => {
      event.preventDefault();
      const formData = new FormData(event.currentTarget);

      try {
        setStatus("authStatus", "Signing in...", "");
        await auth.signInWithEmailAndPassword(clean(formData.get("email")), clean(formData.get("password")));
      } catch (error) {
        console.error("Firebase login failed:", error.code, error.message);
        setStatus("authStatus", readableAuthError(error), "error");
      }
    });

    document.getElementById("resetPasswordButton").addEventListener("click", async () => {
      const email = clean(document.getElementById("loginEmail").value);

      if (!email || !email.includes("@")) {
        setStatus("authStatus", "Enter your login email first, then reset password.", "error");
        return;
      }

      try {
        setStatus("authStatus", "Sending password reset email...", "");
        await auth.sendPasswordResetEmail(email);
        setStatus("authStatus", "Password reset email sent. Check your inbox.", "success");
      } catch (error) {
        console.error("Password reset failed:", error.code, error.message);
        setStatus("authStatus", readableAuthError(error), "error");
      }
    });

    document.getElementById("signupForm").addEventListener("submit", async (event) => {
      event.preventDefault();
      const formData = new FormData(event.currentTarget);
      const profile = {
        name: clean(formData.get("name")),
        phone: clean(formData.get("phone")),
        email: clean(formData.get("email")),
        role: clean(formData.get("role"))
      };
      const password = clean(formData.get("password"));
      const error = validateSignup(profile, password);

      if (error) {
        setStatus("authStatus", error, "error");
        return;
      }

      try {
        setStatus("authStatus", "Creating account...", "");
        const credential = await auth.createUserWithEmailAndPassword(profile.email, password);
        await db.collection("users").doc(credential.user.uid).set({
          ...profile,
          uid: credential.user.uid,
          createdAt: firebase.firestore.FieldValue.serverTimestamp(),
          updatedAt: firebase.firestore.FieldValue.serverTimestamp()
        });
        await credential.user.updateProfile({ displayName: profile.name });
      } catch (error) {
        console.error("Firebase signup failed:", error.code, error.message);
        setStatus("authStatus", readableAuthError(error), "error");
      }
    });

    document.getElementById("logoutButton").addEventListener("click", async () => {
      await auth.signOut();
    });
  }

  function bindNavigation() {
    document.querySelectorAll("[data-view]").forEach((button) => {
      button.addEventListener("click", () => showView(button.dataset.view));
    });
  }

  function bindDonationForm() {
    const form = document.getElementById("donationForm");
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      clearErrors();

      if (!hasRole("donor") && !hasRole("admin")) {
        setStatus("formStatus", "Only donor accounts can create donations.", "error");
        return;
      }

      const donation = readDonationForm(form);
      const errors = validateDonation(donation);

      if (Object.keys(errors).length) {
        showErrors(errors);
        setStatus("formStatus", "Please fix the highlighted fields.", "error");
        return;
      }

      const submitButton = document.getElementById("submitDonation");
      submitButton.disabled = true;
      submitButton.textContent = "Scheduling...";

      try {
        await createDonation(donation);
        form.reset();
        setStatus("formStatus", "Donation scheduled and visible to receivers.", "success");
        showView("donor");
      } catch (error) {
        console.error(error);
        setStatus("formStatus", "Could not save this donation. Check Firestore rules.", "error");
      } finally {
        submitButton.disabled = false;
        submitButton.textContent = "Schedule Donation";
      }
    });
  }

  function bindActions() {
    document.getElementById("refreshDonations").addEventListener("click", refreshData);
    document.getElementById("refreshDonorBoard").addEventListener("click", refreshData);

    document.getElementById("clearLocalData").addEventListener("click", () => {
      refreshData();
    });

    document.getElementById("useDonorLocation").addEventListener("click", fillDonorLocation);
    document.getElementById("receiverForm").addEventListener("input", updateUi);
    document.getElementById("receiverForm").addEventListener("change", updateUi);

    document.getElementById("donationList").addEventListener("click", async (event) => {
      const bookButton = event.target.closest("[data-book-id]");
      if (bookButton) {
        try {
          bookButton.disabled = true;
          await bookDonation(bookButton.dataset.bookId);
        } catch (error) {
          console.error(error);
          setStatus("locationStatus", "Booking failed. Check your receiver role and Firestore rules.", "error");
        } finally {
          bookButton.disabled = false;
        }
      }
    });

    document.getElementById("donorBoard").addEventListener("click", async (event) => {
      const completeButton = event.target.closest("[data-complete-id]");
      if (completeButton) {
        try {
          completeButton.disabled = true;
          await completeDonation(completeButton.dataset.completeId);
        } catch (error) {
          console.error(error);
          setStatus("formStatus", "Could not complete this donation. Check donor role and Firestore rules.", "error");
        } finally {
          completeButton.disabled = false;
        }
      }
    });
  }

  function watchAuthState() {
    if (!auth || !db) {
      setStatus("authStatus", "Firebase Auth or Firestore did not load.", "error");
      showView("auth", true);
      return;
    }

    auth.onAuthStateChanged(async (user) => {
      currentUser = user;
      currentProfile = null;
      stopDonationListener();

      if (!user) {
        donations = [];
        setUserChrome();
        showView("auth", true);
        return;
      }

      try {
        const profileDoc = await db.collection("users").doc(user.uid).get();

        if (!profileDoc.exists) {
          setStatus("authStatus", "This account has no role profile. Create a new account or ask admin to add users profile.", "error");
          await auth.signOut();
          return;
        }

        currentProfile = profileDoc.data();
        setUserChrome();
        fillProfileDefaults();
        loadDonations();
        showView(ROLE_HOME[currentProfile.role] || "landing", true);
      } catch (error) {
        console.error(error);
        setStatus("authStatus", "Could not load your role profile.", "error");
        await auth.signOut();
      }
    });
  }

  function setAuthMode(mode) {
    const loginMode = mode === "login";
    document.getElementById("loginForm").hidden = !loginMode;
    document.getElementById("signupForm").hidden = loginMode;
    document.getElementById("showLogin").classList.toggle("is-active", loginMode);
    document.getElementById("showSignup").classList.toggle("is-active", !loginMode);
    setStatus("authStatus", "", "");
  }

  function setUserChrome() {
    const label = document.getElementById("userLabel");
    const logoutButton = document.getElementById("logoutButton");
    const role = currentProfile ? currentProfile.role : "";
    label.textContent = currentUser && currentProfile
      ? `${currentProfile.name} - ${role}`
      : "Signed out";
    logoutButton.hidden = !currentUser;

    document.querySelector('[data-view="donor"]').hidden = !(hasRole("donor") || hasRole("admin"));
    document.querySelector('[data-view="receiver"]').hidden = !(hasRole("receiver") || hasRole("admin"));
    document.querySelector('[data-view="admin"]').hidden = !hasRole("admin");
  }

  function fillProfileDefaults() {
    if (!currentProfile) {
      return;
    }

    setInputIfEmpty("donorName", currentProfile.name);
    setInputIfEmpty("phone", currentProfile.phone);
    setInputIfEmpty("receiverName", currentProfile.name);
    setInputIfEmpty("receiverPhone", currentProfile.phone);
    setInputIfEmpty("receiverCommunity", currentProfile.name);
  }

  function setInputIfEmpty(id, value) {
    const input = document.getElementById(id);

    if (input && !input.value && value) {
      input.value = value;
    }
  }

  function refreshData() {
    loadDonations();
    updateUi();
    setStatus("locationStatus", "Dashboard refreshed.", "success");
  }

  function showView(id, force) {
    if (!force && id !== "auth" && !currentProfile) {
      showView("auth", true);
      return;
    }

    if (!force && !canOpenView(id)) {
      const home = ROLE_HOME[currentProfile.role] || "landing";
      showView(home, true);
      return;
    }

    document.querySelectorAll(".view").forEach((section) => {
      section.classList.toggle("is-active", section.id === id);
    });

    document.querySelectorAll(".nav-actions button").forEach((button) => {
      button.classList.toggle("is-active", button.dataset.view === id);
    });

    if (id === "receiver") {
      startMap();
    }

    updateUi();
  }

  function canOpenView(id) {
    if (id === "landing") {
      return !!currentProfile;
    }

    if (id === "donor") {
      return hasRole("donor") || hasRole("admin");
    }

    if (id === "receiver") {
      return hasRole("receiver") || hasRole("admin");
    }

    if (id === "admin") {
      return hasRole("admin");
    }

    return id === "auth";
  }

  function readDonationForm(form) {
    const formData = new FormData(form);
    const donorLat = Number(formData.get("donorLat"));
    const donorLng = Number(formData.get("donorLng"));

    return {
      donorUid: currentUser.uid,
      donorName: clean(formData.get("donorName")) || currentProfile.name,
      phone: clean(formData.get("phone")) || currentProfile.phone,
      location: clean(formData.get("location")),
      foodType: clean(formData.get("foodType")),
      quantity: Number(formData.get("quantity")),
      delivery: clean(formData.get("delivery")),
      safetyStatus: clean(formData.get("safetyStatus")),
      pickupStart: clean(formData.get("pickupStart")),
      pickupEnd: clean(formData.get("pickupEnd")),
      storage: clean(formData.get("storage")),
      notes: clean(formData.get("notes")),
      lat: Number.isFinite(donorLat) ? donorLat : randomNear(FALLBACK_LOCATION[0], 0.025),
      lng: Number.isFinite(donorLng) ? donorLng : randomNear(FALLBACK_LOCATION[1], 0.025),
      status: "available",
      receiver: null,
      createdAt: Date.now(),
      updatedAt: Date.now()
    };
  }

  function validateDonation(donation) {
    const errors = {};

    if (!donation.donorName) {
      errors.donorName = "Enter the donor name.";
    }

    if (!/^[0-9+\-\s()]{7,15}$/.test(donation.phone)) {
      errors.phone = "Enter a valid phone number.";
    }

    if (!donation.location) {
      errors.location = "Enter the pickup location.";
    }

    if (!Number.isInteger(donation.quantity) || donation.quantity < 1) {
      errors.quantity = "Enter at least 1 meal.";
    }

    if (donation.pickupStart && Number.isNaN(Date.parse(donation.pickupStart))) {
      errors.pickupStart = "Enter a valid pickup start time.";
    }

    if (donation.pickupEnd && Number.isNaN(Date.parse(donation.pickupEnd))) {
      errors.pickupEnd = "Enter a valid pickup end time.";
    }

    if (donation.pickupStart && donation.pickupEnd && Date.parse(donation.pickupEnd) <= Date.parse(donation.pickupStart)) {
      errors.pickupEnd = "Pickup end must be after pickup start.";
    }

    if (!Number.isFinite(donation.lat) || donation.lat < -90 || donation.lat > 90) {
      errors.donorLat = "Enter a valid latitude.";
    }

    if (!Number.isFinite(donation.lng) || donation.lng < -180 || donation.lng > 180) {
      errors.donorLng = "Enter a valid longitude.";
    }

    return errors;
  }

  async function createDonation(donation) {
    const doc = await db.collection("donations").add({
      ...donation,
      createdAt: firebase.firestore.FieldValue.serverTimestamp(),
      updatedAt: firebase.firestore.FieldValue.serverTimestamp()
    });

    donations = [{ ...donation, id: doc.id }, ...donations];
    updateUi();
  }

  async function bookDonation(id) {
    if (!hasRole("receiver") && !hasRole("admin")) {
      setStatus("locationStatus", "Only receiver accounts can book food.", "error");
      return;
    }

    const receiver = readReceiverForm();
    const receiverErrors = validateReceiver(receiver);

    if (receiverErrors.length) {
      setStatus("locationStatus", receiverErrors[0], "error");
      return;
    }

    const donation = donations.find((item) => item.id === id);

    if (!donation || donation.status !== "available") {
      setStatus("locationStatus", "This donation is no longer available.", "error");
      return;
    }

    if (isExpired(donation)) {
      setStatus("locationStatus", "This pickup window has passed. Choose another donation.", "error");
      return;
    }

    const updatedDonation = {
      ...donation,
      status: "booked",
      receiver: {
        ...receiver,
        uid: currentUser.uid,
        bookedAt: Date.now()
      },
      updatedAt: Date.now()
    };

    await db.collection("donations").doc(id).update({
      status: "booked",
      receiver: updatedDonation.receiver,
      updatedAt: firebase.firestore.FieldValue.serverTimestamp()
    });

    donations = donations.map((item) => item.id === id ? updatedDonation : item);
    updateUi();
    setStatus("locationStatus", "Food booked. The donor can now see receiver details.", "success");
  }

  async function completeDonation(id) {
    const donation = donations.find((item) => item.id === id);

    if (!donation || donation.status !== "booked") {
      return;
    }

    if (!hasRole("admin") && donation.donorUid !== currentUser.uid) {
      return;
    }

    const updatedDonation = {
      ...donation,
      status: "completed",
      completedAt: Date.now(),
      updatedAt: Date.now()
    };

    await db.collection("donations").doc(id).update({
      status: "completed",
      completedAt: Date.now(),
      updatedAt: firebase.firestore.FieldValue.serverTimestamp()
    });

    donations = donations.map((item) => item.id === updatedDonation.id ? updatedDonation : item);
    updateUi();
  }

  function readReceiverForm() {
    const form = document.getElementById("receiverForm");
    const formData = new FormData(form);

    return {
      name: clean(formData.get("receiverName")) || (currentProfile && currentProfile.name) || "",
      phone: clean(formData.get("receiverPhone")) || (currentProfile && currentProfile.phone) || "",
      community: clean(formData.get("receiverCommunity")),
      beneficiaryCount: Number(formData.get("beneficiaryCount")) || 0,
      urgency: clean(formData.get("urgency")) || "Medium",
      dietaryNeed: clean(formData.get("dietaryNeed")) || "Any",
      need: clean(formData.get("receiverNeed"))
    };
  }

  function validateReceiver(receiver) {
    const errors = [];

    if (!receiver.name) {
      errors.push("Enter receiver name before booking.");
    }

    if (!/^[0-9+\-\s()]{7,15}$/.test(receiver.phone)) {
      errors.push("Enter a valid receiver phone number.");
    }

    if (!receiver.community) {
      errors.push("Enter receiver community or organization.");
    }

    if (receiver.beneficiaryCount && receiver.beneficiaryCount < 1) {
      errors.push("People served must be at least 1.");
    }

    return errors;
  }

  function loadDonations() {
    donations = [];

    if (!db || unsubscribe) {
      return;
    }

    unsubscribe = db.collection("donations")
      .orderBy("updatedAt", "desc")
      .limit(100)
      .onSnapshot((snapshot) => {
        donations = snapshot.docs.map((doc) => normalizeDonation(doc.id, doc.data()));
        updateUi();
      }, (error) => {
        console.error("Could not load Firebase donations:", error);
        setStatus("locationStatus", "Could not load donations. Check Firestore rules.", "error");
      });
  }

  function stopDonationListener() {
    if (unsubscribe) {
      unsubscribe();
      unsubscribe = null;
    }
  }

  function normalizeDonation(id, data) {
    const createdAt = normalizeDate(data.createdAt);
    const updatedAt = normalizeDate(data.updatedAt || data.createdAt);

    return {
      id,
      donorUid: data.donorUid || "",
      donorName: data.donorName || "Unknown donor",
      phone: data.phone || "",
      location: data.location || "Location not provided",
      foodType: data.foodType || "Meals",
      quantity: Number(data.quantity) || 0,
      delivery: data.delivery || "Needed",
      safetyStatus: data.safetyStatus || "Fresh",
      pickupStart: data.pickupStart || "",
      pickupEnd: data.pickupEnd || "",
      storage: data.storage || "",
      notes: data.notes || "",
      lat: Number(data.lat) || randomNear(FALLBACK_LOCATION[0], 0.025),
      lng: Number(data.lng) || randomNear(FALLBACK_LOCATION[1], 0.025),
      status: data.status || "available",
      receiver: data.receiver || null,
      completedAt: data.completedAt ? normalizeDate(data.completedAt) : null,
      createdAt,
      updatedAt
    };
  }

  function normalizeDate(value) {
    if (!value) {
      return Date.now();
    }

    if (typeof value.toMillis === "function") {
      return value.toMillis();
    }

    return Number(value) || Date.now();
  }

  function updateUi() {
    const visible = visibleDonations();
    const totals = getTotals(donations);
    setText("mealsSaved", totals.availableMeals + totals.bookedMeals);
    setText("activeDonations", totals.available);
    setText("deliveryNeeded", totals.delivery);
    setText("completedMeals", totals.completedMeals);
    setText("co2Reduced", `${totals.co2Reduced} kg`);
    setText("adminMeals", totals.availableMeals + totals.bookedMeals + totals.completedMeals);
    setText("adminDonations", donations.length);
    setText("adminDelivery", totals.delivery);
    setText("adminBooked", totals.booked);
    setText("adminCompleted", totals.completed);
    setText("adminImpact", `${totals.fulfillmentRate}%`);
    setText("adminCo2", `${totals.co2Reduced} kg`);
    renderDonationList();
    renderDonorBoard(visible.donor);
    renderAdminRows();
    renderDonorMarkers();
  }

  function visibleDonations() {
    if (hasRole("admin")) {
      return {
        donor: donations,
        receiver: donations,
        admin: donations
      };
    }

    return {
      donor: donations.filter((donation) => donation.donorUid === (currentUser && currentUser.uid)),
      receiver: donations.filter((donation) => donation.status !== "completed"),
      admin: []
    };
  }

  function getTotals(items) {
    const total = items.reduce((summary, donation) => {
      const quantity = Number(donation.quantity) || 0;

      if (donation.status === "available") {
        summary.available += 1;
        summary.availableMeals += quantity;
      }

      if (donation.status === "booked") {
        summary.booked += 1;
        summary.bookedMeals += quantity;
      }

      if (donation.status === "completed") {
        summary.completed += 1;
        summary.completedMeals += quantity;
      }

      if (donation.delivery === "Needed" && donation.status !== "completed") {
        summary.delivery += 1;
      }

      return summary;
    }, {
      available: 0,
      booked: 0,
      completed: 0,
      delivery: 0,
      availableMeals: 0,
      bookedMeals: 0,
      completedMeals: 0
    });

    total.fulfillmentRate = total.booked + total.completed
      ? Math.round((total.completed / (total.booked + total.completed)) * 100)
      : 0;
    total.co2Reduced = Math.round(total.completedMeals * 0.9);

    return total;
  }

  function renderDonationList() {
    const list = document.getElementById("donationList");
    const receiver = readReceiverForm();
    const ranked = visibleDonations().receiver
      .map((donation) => ({
        ...donation,
        match: scoreDonation(donation, receiver)
      }))
      .sort((a, b) => b.match.score - a.match.score);

    if (!ranked.length) {
      list.innerHTML = '<div class="empty-state">No donations are available right now.</div>';
      renderAiBrief([]);
      return;
    }

    renderAiBrief(ranked);

    list.innerHTML = ranked.map((donation) => `
      <article class="donation-item ${donation.status}">
        <div class="item-head">
          <strong>${escapeHtml(donation.donorName)}</strong>
          <span class="status-badge ${donation.status}">${formatStatus(donation.status)}</span>
        </div>
        <p>${escapeHtml(donation.foodType)} - ${Number(donation.quantity) || 0} meals</p>
        <p>${escapeHtml(donation.location)}</p>
        <p>Delivery: ${escapeHtml(donation.delivery)} | Safety: ${escapeHtml(donation.safetyStatus)}</p>
        <p>Pickup: ${escapeHtml(formatPickupWindow(donation))}</p>
        <p class="ai-line">AI + RAG match: ${donation.match.score}% - ${escapeHtml(donation.match.reason)}</p>
        <p class="rag-line">${escapeHtml(donation.match.guidance)}</p>
        ${donation.status === "available" && !isExpired(donation)
          ? `<button class="primary-btn full-btn" type="button" data-book-id="${escapeHtml(donation.id)}">Book this food</button>`
          : `<p class="locked-line">${escapeHtml(lockReason(donation))}</p>`}
      </article>
    `).join("");
  }

  function renderAiBrief(ranked) {
    const brief = document.getElementById("aiBrief");

    if (!brief) {
      return;
    }

    const top = ranked.find((donation) => donation.status === "available") || ranked[0];

    if (!top) {
      brief.innerHTML = "";
      return;
    }

    brief.innerHTML = `
      <strong>AI recommendation</strong>
      <span>${escapeHtml(top.donorName)} is the best current match at ${top.match.score}%.</span>
      <small>${escapeHtml(top.match.guidance)}</small>
    `;
  }

  function renderDonorBoard(items) {
    const board = document.getElementById("donorBoard");

    if (!items.length) {
      board.innerHTML = '<div class="empty-state">No donor activity yet.</div>';
      return;
    }

    board.innerHTML = items.map((donation) => `
      <article class="donation-item ${donation.status}">
        <div class="item-head">
          <strong>${escapeHtml(donation.donorName)}</strong>
          <span class="status-badge ${donation.status}">${formatStatus(donation.status)}</span>
        </div>
        <p>${escapeHtml(donation.foodType)} - ${Number(donation.quantity) || 0} meals at ${escapeHtml(donation.location)}</p>
        <p>Pickup: ${escapeHtml(formatPickupWindow(donation))}</p>
        <p>Safety: ${escapeHtml(donation.safetyStatus)}${donation.storage ? ` | ${escapeHtml(donation.storage)}` : ""}</p>
        <p>Coordinates: ${donation.lat.toFixed(5)}, ${donation.lng.toFixed(5)}</p>
        ${donation.receiver ? `
          <div class="receiver-chip">
            <strong>Receiver</strong>
            <span>${escapeHtml(donation.receiver.name)} - ${escapeHtml(donation.receiver.community)}</span>
            <span>${escapeHtml(donation.receiver.phone)}</span>
            <span>${escapeHtml(donation.receiver.need || "No extra notes")}</span>
          </div>
        ` : '<p class="locked-line">Waiting for a receiver to book.</p>'}
        ${donation.status === "booked"
          ? `<button class="primary-btn full-btn" type="button" data-complete-id="${escapeHtml(donation.id)}">Mark food completed</button>`
          : ""}
      </article>
    `).join("");
  }

  function renderAdminRows() {
    const rows = document.getElementById("adminRows");
    const items = hasRole("admin") ? donations : [];

    if (!items.length) {
      rows.innerHTML = '<tr><td colspan="8">No donation records yet.</td></tr>';
      return;
    }

    rows.innerHTML = items.map((donation) => `
      <tr>
        <td>${escapeHtml(donation.donorName)}</td>
        <td>${escapeHtml(donation.foodType)}</td>
        <td>${Number(donation.quantity) || 0}</td>
        <td><span class="status-badge ${donation.status}">${formatStatus(donation.status)}</span></td>
        <td>${escapeHtml(donation.receiver ? `${donation.receiver.name} (${donation.receiver.community})` : "Not booked")}</td>
        <td>${escapeHtml(donation.delivery)}</td>
        <td>${escapeHtml(formatPickupWindow(donation))}<br><small>${escapeHtml(donation.safetyStatus)}</small></td>
        <td>${escapeHtml(donation.location)}<br><small>${donation.lat.toFixed(5)}, ${donation.lng.toFixed(5)}</small></td>
      </tr>
    `).join("");
  }

  function scoreDonation(donation, receiver) {
    let score = 55;
    const reasons = [];
    const distance = distanceKm(receiverLocation[0], receiverLocation[1], donation.lat, donation.lng);
    const retrieved = retrieveGuidance(donation, receiver, distance);

    if (donation.status === "available") {
      score += 20;
      reasons.push("available now");
    } else {
      score -= 35;
      reasons.push("already booked");
    }

    if (distance <= 5) {
      score += 15;
      reasons.push(`${distance.toFixed(1)} km away`);
    } else if (distance <= 15) {
      score += 6;
      reasons.push(`${distance.toFixed(1)} km away`);
    } else {
      reasons.push("farther from receiver");
    }

    if (donation.delivery === "Needed") {
      score += 4;
      reasons.push("delivery support needed");
    }

    if (isExpired(donation)) {
      score -= 45;
      reasons.push("pickup window passed");
    } else if (pickupHoursLeft(donation) <= 4) {
      score += 8;
      reasons.push("time sensitive");
    }

    if (donation.safetyStatus === "Packed" || donation.safetyStatus === "Refrigerated") {
      score += 4;
      reasons.push("safer handling");
    }

    if (receiver.urgency === "High" && donation.status === "available") {
      score += 6;
      reasons.push("high urgency");
    }

    if (receiver.beneficiaryCount && donation.quantity >= receiver.beneficiaryCount) {
      score += 5;
      reasons.push("covers group size");
    }

    if (foodPreferenceMatches(donation.foodType, receiver.dietaryNeed)) {
      score += 7;
      reasons.push("food preference fit");
    }

    score += Math.min(8, retrieved.length * 3);

    score = Math.max(5, Math.min(99, score));
    return {
      score,
      reason: reasons.slice(0, 3).join(", "),
      guidance: retrieved[0]
    };
  }

  function retrieveGuidance(donation, receiver, distance) {
    const text = [
      donation.foodType,
      donation.delivery,
      donation.safetyStatus,
      donation.storage,
      formatPickupWindow(donation),
      donation.notes,
      receiver.community,
      receiver.need,
      receiver.urgency,
      receiver.dietaryNeed
    ].join(" ").toLowerCase();
    const foodType = String(donation.foodType || "");
    const urgency = String(receiver.urgency || "Medium");
    const preference = String(receiver.dietaryNeed || "Any");
    const beneficiaryCount = Number(receiver.beneficiaryCount) || 0;

    const matches = RAG_KNOWLEDGE_BASE
      .map((entry) => ({
        entry,
        score: guidanceScore(entry, {
          text,
          foodType,
          urgency,
          preference,
          beneficiaryCount,
          delivery: donation.delivery,
          safetyStatus: donation.safetyStatus,
          distance
        })
      }))
      .filter((match) => match.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 2)
      .map((match) => personalizeGuidance(match.entry, donation, receiver, distance));

    return matches.length ? matches : [fallbackGuidance(donation, receiver, distance)];
  }

  function guidanceScore(entry, context) {
    let score = 0;

    if (entry.foodTypes && entry.foodTypes.includes(context.foodType)) {
      score += 4;
    }

    if (entry.urgencies && entry.urgencies.includes(context.urgency)) {
      score += 3;
    }

    if (entry.preferences && entry.preferences.includes(context.preference)) {
      score += 2;
    }

    if (entry.deliveries && entry.deliveries.includes(context.delivery)) {
      score += 2;
    }

    if (entry.safetyStatuses && entry.safetyStatuses.includes(context.safetyStatus)) {
      score += 2;
    }

    if (entry.maxDistance && context.distance <= entry.maxDistance) {
      score += 3;
    }

    if (entry.minBeneficiaries && context.beneficiaryCount >= entry.minBeneficiaries) {
      score += 3;
    }

    score += entry.tags.filter((tag) => context.text.includes(String(tag).toLowerCase())).length;
    return score;
  }

  function personalizeGuidance(entry, donation, receiver, distance) {
    const quantity = Number(donation.quantity) || 0;
    const people = Number(receiver.beneficiaryCount) || 0;
    const coverage = people ? `${Math.min(100, Math.round((quantity / people) * 100))}% group coverage` : `${quantity} meals available`;
    const distanceText = distance <= 5 ? `${distance.toFixed(1)} km pickup radius` : `${distance.toFixed(1)} km away`;

    return `RAG context: ${entry.guidance}; ${coverage}; ${distanceText}.`;
  }

  function fallbackGuidance(donation, receiver, distance) {
    const food = String(donation.foodType || "food").toLowerCase();
    const urgency = String(receiver.urgency || "Medium").toLowerCase();
    const delivery = donation.delivery === "Needed" ? "coordinate delivery support" : "receiver can plan direct pickup";
    const distanceText = distance <= 5 ? "nearby pickup is practical" : "confirm transport before booking";

    return `RAG context: ${food} donation has ${urgency} urgency fit; ${distanceText}; ${delivery}.`;
  }

  function isExpired(donation) {
    if (donation.status !== "available" || !donation.pickupEnd) {
      return false;
    }

    const end = Date.parse(donation.pickupEnd);
    return Number.isFinite(end) && end < Date.now();
  }

  function pickupHoursLeft(donation) {
    if (!donation.pickupEnd) {
      return Number.POSITIVE_INFINITY;
    }

    const end = Date.parse(donation.pickupEnd);

    if (!Number.isFinite(end)) {
      return Number.POSITIVE_INFINITY;
    }

    return (end - Date.now()) / 36e5;
  }

  function formatPickupWindow(donation) {
    if (!donation.pickupStart && !donation.pickupEnd) {
      return "Flexible pickup";
    }

    const start = donation.pickupStart ? formatDateTime(donation.pickupStart) : "Now";
    const end = donation.pickupEnd ? formatDateTime(donation.pickupEnd) : "Flexible";
    return `${start} to ${end}`;
  }

  function formatDateTime(value) {
    const date = new Date(value);

    if (Number.isNaN(date.getTime())) {
      return "Flexible";
    }

    return date.toLocaleString("en-IN", {
      day: "2-digit",
      month: "short",
      hour: "2-digit",
      minute: "2-digit"
    });
  }

  function lockReason(donation) {
    if (isExpired(donation)) {
      return "Pickup window passed.";
    }

    return `Booked by ${donation.receiver ? donation.receiver.community : "a receiver"}.`;
  }

  function foodPreferenceMatches(foodType, dietaryNeed) {
    if (!dietaryNeed || dietaryNeed === "Any") {
      return true;
    }

    const food = String(foodType).toLowerCase();
    const need = String(dietaryNeed).toLowerCase();

    if (need === "cooked meals") {
      return food.includes("meal") || food.includes("rice") || food.includes("curry");
    }

    if (need === "groceries") {
      return food.includes("grocer");
    }

    if (need === "bakery") {
      return food.includes("bakery");
    }

    if (need === "dairy-free") {
      return !food.includes("dairy");
    }

    return false;
  }

  function startMap() {
    if (!window.L) {
      setStatus("locationStatus", "Map library did not load. Check your internet connection.", "error");
      return;
    }

    ensureMap(FALLBACK_LOCATION);

    if (!navigator.geolocation) {
      setStatus("locationStatus", "Geolocation is unavailable. Showing sample city location.", "error");
      return;
    }

    navigator.geolocation.getCurrentPosition((position) => {
      receiverLocation = [position.coords.latitude, position.coords.longitude];
      updateReceiverLocation(receiverLocation);
      setStatus("locationStatus", "Showing AI-ranked food availability within a 5 km radius.", "success");
      updateUi();
    }, () => {
      receiverLocation = FALLBACK_LOCATION;
      updateReceiverLocation(FALLBACK_LOCATION);
      setStatus("locationStatus", "Location permission was not granted. Showing sample city location.", "error");
    }, {
      enableHighAccuracy: true,
      timeout: 8000,
      maximumAge: 60000
    });
  }

  function ensureMap(location) {
    if (map) {
      setTimeout(() => map.invalidateSize(), 0);
      return;
    }

    map = L.map("map", {
      scrollWheelZoom: false
    }).setView(location, 13);

    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      attribution: "&copy; OpenStreetMap contributors"
    }).addTo(map);

    donorLayer = L.layerGroup().addTo(map);
    updateReceiverLocation(location);
    renderDonorMarkers();
  }

  function updateReceiverLocation(location) {
    if (!map) {
      return;
    }

    map.setView(location, 13);

    if (!receiverMarker) {
      receiverMarker = L.marker(location).addTo(map).bindPopup("Receiver location");
      radiusCircle = L.circle(location, {
        radius: 5000,
        color: "#26734d",
        fillColor: "#26734d",
        fillOpacity: 0.08
      }).addTo(map);
      return;
    }

    receiverMarker.setLatLng(location);
    radiusCircle.setLatLng(location);
  }

  function renderDonorMarkers() {
    if (!donorLayer) {
      return;
    }

    donorLayer.clearLayers();
    visibleDonations().receiver
      .filter((donation) => donation.status !== "completed")
      .forEach((donation) => {
        L.marker([donation.lat, donation.lng])
          .addTo(donorLayer)
          .bindPopup(`${escapeHtml(donation.donorName)}<br>${escapeHtml(donation.foodType)}: ${Number(donation.quantity) || 0} meals<br>Status: ${formatStatus(donation.status)}`);
      });
  }

  function fillDonorLocation() {
    if (!navigator.geolocation) {
      setStatus("formStatus", "Geolocation is unavailable in this browser.", "error");
      return;
    }

    navigator.geolocation.getCurrentPosition((position) => {
      document.getElementById("donorLat").value = position.coords.latitude.toFixed(6);
      document.getElementById("donorLng").value = position.coords.longitude.toFixed(6);
      setStatus("formStatus", "Pickup coordinates added.", "success");
    }, () => {
      setStatus("formStatus", "Could not access location. You can enter coordinates manually.", "error");
    }, {
      enableHighAccuracy: true,
      timeout: 8000,
      maximumAge: 60000
    });
  }

  function validateSignup(profile, password) {
    if (!profile.name) {
      return "Enter your name or organization.";
    }

    if (!/^[0-9+\-\s()]{7,15}$/.test(profile.phone)) {
      return "Enter a valid phone number.";
    }

    if (!profile.email || !profile.email.includes("@")) {
      return "Enter a valid email address.";
    }

    if (password.length < 6) {
      return "Password must be at least 6 characters.";
    }

    if (!["donor", "receiver"].includes(profile.role)) {
      return "Choose donor or receiver.";
    }

    return "";
  }

  function hasRole(role) {
    return currentProfile && currentProfile.role === role;
  }

  function showErrors(errors) {
    Object.entries(errors).forEach(([field, message]) => {
      const errorNode = document.querySelector(`[data-error-for="${field}"]`);
      const input = document.getElementById(field);

      if (errorNode) {
        errorNode.textContent = message;
      }

      if (input) {
        input.setAttribute("aria-invalid", "true");
      }
    });
  }

  function clearErrors() {
    document.querySelectorAll(".field-error").forEach((node) => {
      node.textContent = "";
    });

    document.querySelectorAll("[aria-invalid]").forEach((node) => {
      node.removeAttribute("aria-invalid");
    });
  }

  function setStatus(id, message, type) {
    const node = document.getElementById(id);
    if (!node) {
      return;
    }

    node.textContent = message;
    node.className = `status-line ${type || ""}`.trim();
  }

  function setText(id, value) {
    const node = document.getElementById(id);
    if (node) {
      node.textContent = typeof value === "number" ? value.toLocaleString("en-IN") : value;
    }
  }

  function formatStatus(status) {
    const labels = {
      available: "Available",
      booked: "Booked",
      completed: "Completed"
    };

    return labels[status] || "Available";
  }

  function readableAuthError(error) {
    const messages = {
      "auth/email-already-in-use": "This email is already registered. Try login.",
      "auth/invalid-credential": "Invalid login credentials. Check the email/password or reset your password.",
      "auth/invalid-email": "Enter a valid email address.",
      "auth/user-not-found": "No account found for this email.",
      "auth/wrong-password": "Incorrect password.",
      "auth/weak-password": "Password must be at least 6 characters.",
      "auth/operation-not-allowed": "Enable Email/Password sign-in in Firebase Authentication."
    };

    return messages[error.code] || error.message || "Authentication failed.";
  }

  function clean(value) {
    return String(value || "").trim();
  }

  function randomNear(center, spread) {
    return Number((center + ((Math.random() - 0.5) * spread)).toFixed(6));
  }

  function distanceKm(lat1, lng1, lat2, lng2) {
    const earthRadius = 6371;
    const dLat = toRad(lat2 - lat1);
    const dLng = toRad(lng2 - lng1);
    const a = Math.sin(dLat / 2) * Math.sin(dLat / 2)
      + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2))
      * Math.sin(dLng / 2) * Math.sin(dLng / 2);
    return earthRadius * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }

  function toRad(value) {
    return value * Math.PI / 180;
  }

  function escapeHtml(value) {
    return String(value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#039;");
  }
}());
