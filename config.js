// Configure optional hosted services before deploying TRACE X.
// Keep these values empty until the project owner has created the accounts/forms.
export const APP_CONFIG = {
  // Example: "https://formspree.io/f/your-form-id"
  // Formspree accepts the browser AJAX request with FormData and an Accept: application/json header.
  feedbackEndpoint: "https://formspree.io/f/xppraydy",

  // Exact production host, without protocol or path; example: "trace-x.example.com".
  // Register the same domain in your Plausible account before setting this.
  plausibleDomain: ""
};
