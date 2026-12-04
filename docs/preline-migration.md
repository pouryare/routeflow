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

## Remaining selected demo mappings

These entries identify the existing Routeflow adaptation and explicitly name conditional or unfinished behavior. They describe original implementations; they do not imply licensed source was copied.

| Preline demo | Routeflow use or remaining work |
| --- | --- |
| [Sliding Client Logos](https://preline.co/blocks/marketing/marquee/#sliding-client-logos) | Deferred: public landing page requires approved client assets. |
| [Mixed Search Results List with Avatars Breadcrumbs and Badges](https://preline.co/blocks/command-palettes/search/#mixed-search-results-list-with-avatars-breadcrumbs-and-badges) | SearchOverlay — mixed customer, order, user, note and image results. |
| [Sectioned Search Results Panel with Actions Categories and Resources](https://preline.co/blocks/command-palettes/search/#sectioned-search-results-panel-with-actions-categories-and-resources) | SearchOverlay and /settings/search — grouped actions, pages, tutorials and records. |
| [Status Menu with Color Dots](https://preline.co/blocks/ui-components/selection-menus/#status-menu-with-color-dots) | ScheduleVisitEditor — labeled visit-status radios with color dots. |
| [Assignment Menu with Avatars](https://preline.co/blocks/ui-components/selection-menus/#assignment-menu-with-avatars) | BulkEditSheet and task-board filters — people choices and avatars. |
| [Move to Menu with Label List](https://preline.co/blocks/ui-components/selection-menus/#move-to-menu-with-label-list) | Board and BoardMobile — permitted lane moves with outcomes. |
| [Snooze Menu with Preset Times](https://preline.co/blocks/ui-components/selection-menus/#snooze-menu-with-preset-times) | SnoozeChoices — Tehran-local preset and custom reminder times. |
| [Checkbox List Menu with Search](https://preline.co/blocks/ui-components/selection-menus/#checkbox-list-menu-with-search) | UserRoleField — searchable role choices with descriptions. |
| [View Mode Select](https://preline.co/blocks/ui-components/select-menus/#view-mode-select) | ViewTabs and task board — labeled view switches. |
| [People Tagging Select](https://preline.co/blocks/ui-components/tagging-selects/#people-tagging-select) | Board — searchable multi-person filters and removable chips. |
| [Floating Canvas Toolbar](https://preline.co/blocks/ui-components/editor-and-toolbar-menus/#floating-canvas-toolbar) | LayersPanel — map layers and basemap controls. |
| [Icon Segmented Control](https://preline.co/blocks/ui-components/segmented-controls/#icon-segmented-control) | ScheduleBoard and CrmBoard — short view switches. |
| [Tag Chip Group with Overflow Menu](https://preline.co/blocks/ui-components/tag-chips/#tag-chip-group-with-overflow-menu) | ActiveTags and task-board filters — removable selections. |
| [Soft Badge](https://preline.co/blocks/ui-components/badge-styles/#soft-badge) | StatusBadge — reusable labeled role/category surfaces. |
| [Soft Status Badges](https://preline.co/blocks/ui-components/status-badges/#soft-status-badges) | StatusBadge and OrderStatusPanel — labeled workflow state. |
| [Avatar Radio Group with Check Badge](https://preline.co/blocks/forms/option-pickers/#avatar-radio-group-with-check-badge) | DriverPicker — avatar radio choices for assigning a driver. |
| [Segmented Recurrence Picker](https://preline.co/blocks/forms/option-pickers/#segmented-recurrence-picker) | TaskRecurrences — recurrence editing for supported tasks. |
| [Radio List with Descriptions](https://preline.co/blocks/forms/selectable-cards-and-lists/#radio-list-with-descriptions) | UserRoleField — role selection with descriptions. |
| [Account Profile Form](https://preline.co/blocks/forms/pages-and-settings/#account-profile-form) | Users AvatarCell — account avatar upload and crop. |
| [Receipt Dropzone with Preview](https://preline.co/blocks/forms/file-upload-forms/#receipt-dropzone-with-preview) | ExpenseFlow and PaymentAttachment — receipt preview, retry and progress. |
| [Banner Image Upload Card](https://preline.co/blocks/forms/file-upload-forms/#banner-image-upload-card) | LessonManager — crop, preview, replace and remove Academy covers. |
| [Add Expense Modal](https://preline.co/blocks/forms/create-and-edit-form-modals/#add-expense-modal) | ExpenseEntry and ExpenseFlow — shared expense workflows. |
| [Discount Modal](https://preline.co/blocks/forms/create-and-edit-form-modals/#discount-modal) | DiscountSection and DiscountSettingsForm — order and policy editing. |
| [Search and Date Filter Toolbar](https://preline.co/blocks/forms/filter-bars/#search-and-date-filter-toolbar) | SearchDateToolbar — Orders and Payments. |
| [Transaction Filter Panel](https://preline.co/blocks/forms/filter-panels/#transaction-filter-panel) | PaymentsPanel and CrmBoard — filters and clear actions. |
| [Price Range Filter with Chart](https://preline.co/blocks/forms/range-controls/#price-range-filter-with-chart) | CatalogueBrowser and RangeBar — histogram plus exact numeric inputs. |
| [Setup Flow Card with Action List](https://preline.co/blocks/authentication/set-up-flows/#setup-flow-card-with-action-list) | SetupChecklistCard — next action and progress on Today. |
| [Collapsible Activity Feed](https://preline.co/blocks/data-display/activity-feeds/#collapsible-activity-feed) | AuditHistoryCard — collapsible scoped audit events. |
| [Customer Activity Timeline](https://preline.co/blocks/data-display/activity-feeds/#customer-activity-timeline) | BusinessProfile and ActivityTimeline — customer history. |
| [Support Activity Timeline](https://preline.co/blocks/data-display/activity-feeds/#support-activity-timeline) | ComplaintsPanel — complaint status and support timeline. |
| [Compact Activity Feed Panel](https://preline.co/blocks/data-display/activity-feeds/#compact-activity-feed-panel) | Today and ActivityTimeline — compact recent activity. |
| [Comment Thread with Images](https://preline.co/blocks/data-display/activity-feeds/#comment-thread-with-images) | PhotoGallery — customer-image preview and scoped comment thread; photos may be linked to visits. Shared district geography does not yet have a safe tenant-specific discussion scope. |
| [Activity Feed with Rich Text Editor](https://preline.co/blocks/data-display/activity-feeds/#activity-feed-with-rich-text-editor) | RecordChat and AddReminder — list composer, bold and italic formatting for selected text or the whole message, and editable follow-up draft. Text stays plain in storage; validated formatting ranges are stored separately and rendered without HTML. |
| [History Timeline Slider](https://preline.co/blocks/data-display/timelines/#history-timeline-slider) | BusinessProfile — customer milestone navigation. |
| [Changelog Timeline](https://preline.co/blocks/data-display/timelines/#changelog-timeline) | /settings/updates — release timeline. |
| [Order Status Timeline](https://preline.co/blocks/data-display/timelines/#order-status-timeline) | OrderStatusPanel — chronological order events and exceptions. |
| [Career Timeline with Logo Markers](https://preline.co/blocks/data-display/timelines/#career-timeline-with-logo-markers) | Staff profile — documented access changes in the activity timeline. |
| [Daily Expense Bar Chart with Range Filter and Period Stepper](https://preline.co/blocks/data-display/bar-charts/#daily-expense-bar-chart-with-range-filter-and-period-stepper) | ExpensesComposition — daily bars and period stepper. |
| [Dual Series Area Chart Card with Legends](https://preline.co/blocks/data-display/line-and-area-charts/#dual-series-area-chart-card-with-legends) | Sales Summary and SplineChart — comparison trends with legends. |
| [Stacked Column Chart Card with Side Breakdown](https://preline.co/blocks/data-display/chart-compositions/#stacked-column-chart-card-with-side-breakdown) | ExpensesComposition — stacked daily values and totals. |
| [Report KPI Cards with Icons](https://preline.co/blocks/data-display/kpi-cards/#report-kpi-cards-with-icons) | Today and Sales Summary — labeled KPI cards. |
| [KPI Cards with Line Sparklines](https://preline.co/blocks/data-display/spark-charts/#kpi-cards-with-line-sparklines) | Sales Summary and Sparkline — historical trends. |
| [Category Spending Comparison List with Share Bars](https://preline.co/blocks/data-display/ranking-cards/#category-spending-comparison-list-with-share-bars) | Lead Sources — conversion rankings and share bars. |
| [Goal Progress Bar Card](https://preline.co/blocks/data-display/progress-cards/#goal-progress-bar-card) | SetupChecklistCard — measurable setup progress. |
| [Project Table with Progress Bars](https://preline.co/blocks/data-display/project-tables/#project-table-with-progress-bars) | PurchaseOrderCard and batches — line-level progress. |
| [Market Cap Table with Trend Sparklines](https://preline.co/blocks/data-display/analytics-tables/#market-cap-table-with-trend-sparklines) | Representatives — per-row delivery sparklines. |
| [Month Calendar View with Event Grid](https://preline.co/blocks/productivity/calendar-views/#month-calendar-view-with-event-grid) | ScheduleBoard — Jalali month grid. |
| [Day Calendar View with Event Timeline](https://preline.co/blocks/productivity/calendar-views/#day-calendar-view-with-event-timeline) | ScheduleBoard — selected-day visit and run agenda. |
| [Admin Project Kanban Board with Filter Bar and Progress Cards](https://preline.co/blocks/productivity/kanban-board-layouts/#admin-project-kanban-board-with-filter-bar-and-progress-cards) | Board — task lanes and participant filters. |
| [CRM Pipeline Board with Company Cards and Value Metrics](https://preline.co/blocks/productivity/kanban-board-layouts/#crm-pipeline-board-with-company-cards-and-value-metrics) | CrmBoard — customer pipeline using existing outcome workflow. |
| [Purchase Order Kanban Board with Product Cards](https://preline.co/blocks/productivity/kanban-board-layouts/#purchase-order-kanban-board-with-product-cards) | Stock Orders — purchase-order lanes. |
| [Task Card with Issue Tags and Progress Bar](https://preline.co/blocks/productivity/kanban-board-cards/#task-card-with-issue-tags-and-progress-bar) | Board and BoardMobile — task cards and permitted transitions. |
| [Purchase Order Card with Product Image Group](https://preline.co/blocks/productivity/kanban-board-cards/#purchase-order-card-with-product-image-group) | PurchaseOrderCard — product image group and received quantities. |
| [Transfer Amount Form with Quick Amount Buttons](https://preline.co/blocks/forms/transfer-forms/#transfer-amount-form-with-quick-amount-buttons) | TransferSheet — amount and quick choices. |
| [Transfer Review Card with Editable Transfer and Recipient Details](https://preline.co/blocks/billing-and-payments/payment-transaction-details/#transfer-review-card-with-editable-transfer-and-recipient-details) | TransferSheet — review before confirmation. |
| [Received Transaction Detail Card with Update Timeline and Download Action](https://preline.co/blocks/billing-and-payments/payment-transaction-details/#received-transaction-detail-card-with-update-timeline-and-download-action) | PaymentDetails and PaymentAttachment — scoped detail, timeline and receipt download. |
| [Transfer Success Message with Action Buttons](https://preline.co/blocks/feedback-states/success-states/#transfer-success-message-with-action-buttons) | TransferSheet — success after persistence. |
| [Carded Invoice Page with Header Actions and Totals](https://preline.co/blocks/billing-and-payments/invoice-layouts/#carded-invoice-page-with-header-actions-and-totals) | Official invoice page — staff detail and customer PDF actions. |

## Palette and CSS

The pilot sets the background and accent at the `.meridian` scope on pages with `data-preline-demo`. Marked pages include Users, full search, Today, Sales Summary, CRM, the gallery, Schedule, the task board, Payments, Expenses and purchase orders, Groups, Representatives, notification and rule settings, Discounts, Orders and invoices. Migrated screens use Preline’s standard 4/6/8/12/16 px circular radius scale for small through 2xl corners, while explicit pills and pocket document faces keep their shapes. Cards use subtle neutral borders and shadows; buttons and inputs follow the same rounded, lightly bordered treatment while retaining Persian typography and 44 px touch targets. Light mode uses a white canvas and blue-700 accent. Dark mode uses neutral-800 and blue-500 with blue-400 accent text. The extended contrast setting uses the app's high-contrast palette. Both in-page controls and the search overlay inherit the same tokens.

Review the skin and accent overrides, the mobile chrome rules, `.acct-cards--tiles`, `.sheet-on-mobile` and the responsive sidebar before adding global styles. Add block overrides within the component scope. Keep the app's Persian font, logical inline directions, minimum hit sizes and existing map tile sources.

The profile color picker offers the nine named Preline block themes. An owner sets the organization default; each member can follow it or save a personal override. The server stores these choices per organization and user, with blue as the fallback. The setting changes the app's accent and leaves semantic success, warning and error colors intact. Light/dark and high-contrast preferences remain independent; map geometry retains its separate visibility palette.

## Overlay ownership

| Overlay | Focus and dismissal owner |
| --- | --- |
| Compact menu, schedule, account and group editors | HeroUI Drawer through `BottomSheet` |
| Global search | React Aria `FocusScope` contains focus. `SearchSlot` returns focus after exit. |
| Map layers | React Aria `FocusScope` returns focus and contains it on phones. Desktop can interact with the map while the panel stays open. |
| Team profile and help | Team profiles use the shared sheet on phones and HeroUI Popover on desktop; help uses Popover. Each owns dismissal and focus return. |

Use native controls first and check keyboard behavior against the relevant APG pattern. WAI-ARIA 1.3 is a Working Draft. Verify behavior in the browsers and assistive technology Routeflow uses. For any future block that needs a Preline DOM plugin, initialize it after that block mounts and clean up when it unmounts or the route changes. [WAI-ARIA 1.3](https://www.w3.org/TR/wai-aria-1.3/) · [ARIA Authoring Practices Guide](https://www.w3.org/WAI/ARIA/apg/) · [Preline Next.js guide](https://preline.co/docs/guides/nextjs.html)
