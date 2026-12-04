# Preline migration source index

Routeflow uses original React markup and existing HeroUI, React Aria and MapLibre behavior for the implementations below. GitHub shows the repository as private. Confirm Preline Pro access and contributor seats before using paid source. [Preline license](https://preline.co/license.html)

| Preline demo | Routeflow surface | Adaptation |
| --- | --- | --- |
| [Single Wide Sidebar Layout](https://preline.co/blocks/navigation-layout/multi-panel-layouts/#single-wide-sidebar-layout) | `DesktopSidebar` | RTL start edge, role navigation, collapsible for dense screens |
| [Floating Website Header](https://preline.co/blocks/marketing/floating-headers/#floating-website-header) and [Website Header with Offcanvas Menu](https://preline.co/blocks/marketing/website-headers/#website-header-with-offcanvas-menu) | `AppHeader`, `BottomNav` | Shared role destinations, compact header and labeled navigation drawer |
| [Pinned File Preview Cards](https://preline.co/blocks/data-display/file-views/#pinned-file-preview-cards) | `PocketCard` | Visible page edges and existing document order |
| [Team Directory Table with Actions](https://preline.co/blocks/marketing/team-sections/#team-directory-table-with-actions) | Users, Groups and Representatives | Desktop table, phone cards and shared editing sheet |
| [Avatar Group with Profile Popovers](https://preline.co/blocks/ui-components/profile-popovers/#avatar-group-with-profile-popovers) | `SalesTeamCard`, `TeamProfilePopover` | Per-person sales metrics |
| [Rotating Announcement Banner](https://preline.co/blocks/marketing/announcement-banners/#rotating-announcement-banner) | `WhatsNewCard` | Role-specific release notes, pause, dismiss and static reduced-motion view |
| [Search Modal with Topic Chips and Icon Led Results](https://preline.co/blocks/command-palettes/command-palette-modals/#search-modal-with-topic-chips-and-icon-led-results) | `SearchOverlay` | Persian matching, account-scoped recents, map handoff and scoped keyboard handling |
| [Search Results Page with Mixed Records and Filter Tabs](https://preline.co/blocks/command-palettes/search/#search-results-page-with-mixed-records-and-filter-tabs) and [Help Topic Search List with Hover Rows](https://preline.co/blocks/command-palettes/search/#help-topic-search-list-with-hover-rows) | `/settings/search`, `TutorialList` | Server-scoped records, type filters and tutorial search handoff |
| [Search Modal with Suggestion Rows and Product Card Carousel](https://preline.co/blocks/command-palettes/command-palette-modals/#search-modal-with-suggestion-rows-and-product-card-carousel) | `CatalogueBrowser` | Matching product cards reuse catalogue images and pricing |
| [Action Menu with Destructive Action](https://preline.co/blocks/ui-components/dropdown-menus/#action-menu-with-destructive-action) | `RecordActions` | Labeled touch controls and an explicit destructive confirmation |
| [Status Settings Form Card](https://preline.co/blocks/forms/advanced/#status-settings-form-card) and [Notification Preferences Table](https://preline.co/blocks/forms/pages-and-settings/#notification-preferences-table) | Admin Rules and Notification Settings | Rule status and history, responsive notification preference matrix |
| [Removable Input Row List](https://preline.co/blocks/forms/advanced/#removable-input-row-list) | `AllocationEditor` | Repeatable receipt allocations with server limits |
| [Theme Appearance Picker](https://preline.co/blocks/forms/option-pickers/#theme-appearance-picker) and [Split Selector with Options](https://preline.co/blocks/forms/option-pickers/#split-selector-with-options) | `SkinToggle`, `NavAppSetting` | Persian radio groups with selection marks |
| [Compact Model Select with Icons](https://preline.co/blocks/ui-components/embedded-and-compact-selects/#compact-model-select-with-icons) and [Centered Icon Checkboxes](https://preline.co/blocks/forms/option-pickers/#centered-icon-checkboxes) | `LayersPanel` | Keyboard basemap selection, independent overlays and self-hosted map tiles |
| [Segmented Progress with Legend Grid](https://preline.co/blocks/ui-components/progress-indicators/#segmented-progress-with-legend-grid), [Gradient Progress Bar with Marker](https://preline.co/blocks/ui-components/progress-indicators/#gradient-progress-bar-with-marker) and [Order Status Progress Tracker](https://preline.co/blocks/ui-components/progress-indicators/#order-status-progress-tracker) | Batches, Today and Order Detail | Labeled counts, sales target marker and workflow steps with exception status |
| [Month Calendar View with Daily Events Drawer](https://preline.co/blocks/productivity/calendar-drawers/#month-calendar-view-with-daily-events-drawer) and [Edit Event Drawer with Schedule Form](https://preline.co/blocks/productivity/calendar-drawers/#edit-event-drawer-with-schedule-form) | `ScheduleBoard`, `ScheduleVisitEditor` | Jalali dates, visit permissions and responsive day agenda |
| [Compact Invoice Page with Detail Grid and Totals](https://preline.co/blocks/billing-and-payments/invoice-layouts/#compact-invoice-page-with-detail-grid-and-totals) | `/sales/orders/[id]/invoice` | Authorized invoice content, A4 export and embedded OFL Vazirmatn |
| [Account Shortcut Grid with Icons and Descriptions](https://preline.co/blocks/feedback-states/action-cards-and-shortcut-links/#account-shortcut-grid-with-icons-and-descriptions) and [Selected Contacts Action Bar with Dark Background](https://preline.co/blocks/feedback-states/action-cards-and-shortcut-links/#selected-contacts-action-bar-with-dark-background) | Today and `CrmBoard` | Role-gated shortcuts and a counted mobile selection bar |


Additional adaptations:

| Preline demo | Routeflow surface | Adaptation |
| --- | --- | --- |
| [Search Results Panel with App Shortcuts User Rows and Files](https://preline.co/blocks/command-palettes/search/#search-results-panel-with-app-shortcuts-user-rows-and-files) | `SearchOverlay`, `/settings/search` | Scoped customer and district images open the gallery; results cover its latest 500 images |
| [Event Result List with Time Slots and Attendees](https://preline.co/blocks/command-palettes/search/#event-result-list-with-time-slots-and-attendees) | `ScheduleEventSearch` | Scoped visits and runs open their selected day; no times are invented |
| [Removable Input Row List](https://preline.co/blocks/forms/advanced/#removable-input-row-list) | `DiscountSection` | Commission split rows use stable payer identities and a focus destination after removal |
| [Image Upload Card with Removable Media Grid](https://preline.co/blocks/forms/image-upload-forms/#image-upload-card-with-removable-media-grid) | `PhotoGallery` | Captioned customer media, progress, retry and scoped removal |
| [Milestone Timeline with Images](https://preline.co/blocks/data-display/timelines/#milestone-timeline-with-images) | `PhotoGallery`, `ActivityTimeline` | Customer images in chronological order; newly uploaded images may be linked to a verified customer visit |
| [Week Calendar View with Event Columns](https://preline.co/blocks/productivity/calendar-views/#week-calendar-view-with-event-columns) | `ScheduleBoard` | Seven Jalali day columns show visits and delivery runs, including adjacent months |
| [Payment Timeline with Detail Panel](https://preline.co/blocks/data-display/timelines/#payment-timeline-with-detail-panel) and [Receipt Breakdown Timeline](https://preline.co/blocks/data-display/timelines/#receipt-breakdown-timeline) | `PaymentDetails` | Persisted receipt and allocation events |
| [Expense Breakdown Card with Pie Chart and Category List](https://preline.co/blocks/data-display/pie-radial-charts/#expense-breakdown-card-with-pie-chart-and-category-list) | Accounting Expenses, `DonutChart` | Actual expense categories with accessible table equivalent |

## Palette and CSS

The pilot sets the background and accent at the `.meridian` scope on pages with `data-preline-demo`. Marked pages include Users, full search, Today, Sales Summary, CRM, the gallery, Schedule, the task board, Payments, Expenses and purchase orders, Groups, Representatives, notification and rule settings, Discounts, Orders and invoices. Light mode uses a white canvas and blue-700 accent. Dark mode uses neutral-800 and blue-500 with blue-400 accent text. The extended contrast setting uses the app's high-contrast palette. Both in-page controls and the search overlay inherit the same tokens.

Review the skin and accent overrides, the mobile chrome rules, `.acct-cards--tiles`, `.sheet-on-mobile` and the responsive sidebar before adding global styles. Add block overrides within the component scope. Keep the app's Persian font, logical inline directions, minimum hit sizes and existing map tile sources.

## Overlay ownership

| Overlay | Focus and dismissal owner |
| --- | --- |
| Compact menu, schedule, account and group editors | HeroUI Drawer through `BottomSheet` |
| Global search | React Aria `FocusScope` contains focus. `SearchSlot` returns focus after exit. |
| Map layers | React Aria `FocusScope` returns focus and contains it on phones. Desktop can interact with the map while the panel stays open. |
| Team profile and help | Team profiles use the shared sheet on phones and HeroUI Popover on desktop; help uses Popover. Each owns dismissal and focus return. |

Use native controls first and check keyboard behavior against the relevant APG pattern. WAI-ARIA 1.3 is a Working Draft. Verify behavior in the browsers and assistive technology Routeflow uses. For any future block that needs a Preline DOM plugin, initialize it after that block mounts and clean up when it unmounts or the route changes. [WAI-ARIA 1.3](https://www.w3.org/TR/wai-aria-1.3/) · [ARIA Authoring Practices Guide](https://www.w3.org/WAI/ARIA/apg/) · [Preline Next.js guide](https://preline.co/docs/guides/nextjs.html)
