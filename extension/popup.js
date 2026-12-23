document.addEventListener("DOMContentLoaded", () => {
  const urlInput = document.getElementById("url");
  const titleInput = document.getElementById("title");
  const tokenInput = document.getElementById("token");
  const saveBtn = document.getElementById("saveBtn");
  const statusDiv = document.getElementById("status");

  // Populate active tab URL and title
  if (chrome.tabs) {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      if (tabs[0]) {
        urlInput.value = tabs[0].url || "";
        titleInput.value = tabs[0].title || "";
      }
    });
  }

  // Load saved token from localStorage
  tokenInput.value = localStorage.getItem("aetheros_token") || "";

  saveBtn.addEventListener("click", async () => {
    const token = tokenInput.value.trim();
    const url = urlInput.value.trim();
    const title = titleInput.value.trim();

    if (!token) {
      statusDiv.textContent = "Please enter your Clerk Auth Token.";
      statusDiv.style.color = "#f87171";
      return;
    }

    if (!url) {
      statusDiv.textContent = "No valid URL found.";
      statusDiv.style.color = "#f87171";
      return;
    }

    localStorage.setItem("aetheros_token", token);
    statusDiv.textContent = "Saving to AetherOS...";
    statusDiv.style.color = "#a78bfa";

    try {
      const response = await fetch("http://localhost:5000/api/items/link", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ url, title }),
      });

      const data = await response.json();
      if (data.success) {
        statusDiv.textContent = "Saved successfully!";
        statusDiv.style.color = "#34d399";
        setTimeout(() => window.close(), 1500);
      } else {
        throw new Error(data.error || "Failed to save link");
      }
    } catch (err) {
      statusDiv.textContent = err.message || "Network error";
      statusDiv.style.color = "#f87171";
    }
  });
});
