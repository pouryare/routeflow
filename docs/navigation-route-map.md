# نقشهٔ ناوبری و مسیرهای RouteFlow

منو و گروه‌بندی این مرحله روی مسیرهای فعلی کار می‌کنند. ستون «مسیر پیشنهادی» مبنای مرحلهٔ بعد است. صفحه‌های جزئیات از مقصد مادر باز می‌شوند. مسیرهای سیستمی و حساب شخصی در منوی اصلی قرار نمی‌گیرند.

نقش‌ها در جدول کوتاه شده‌اند. س = مدیر سامانه، ع = مدیرعامل، گ = مدیر فروش، ن = معاون مدیرعامل، ف = کارشناس فروش تلفنی، م = کارشناس فروش میدانی، ر = راننده، ذ = عضو هیئت‌مدیره / ذی‌نفع، ح = حسابدار.

نقش‌های مقصدهای منو از `appTabs` گرفته شده‌اند. شرط‌های تکمیلی صفحه‌های جزئیات جدا ذکر شده‌اند. دامنهٔ سازمان، گروه و سند همچنان تابع کنترل دسترسی همان صفحه است. مقایسهٔ نقش‌های منو و دسترسی پیش از جابه‌جایی مسیرها دوباره انجام می‌شود.

## کار روزانه

| مسیر فعلی | مسیر پیشنهادی | نقش‌های مجاز و شرط دسترسی |
|---|---|---|
| `/driver` | `/work/route` | م، ر |
| `/sales/pocket` | `/work/pocket` | س، ع، گ، ن، ف |
| `/sales/tasks` | `/work/tasks` | س، ع، گ، ن |
| `/sales/today` | `/work/today` | س، ع، گ، ن، ف |

## مشتریان و سرنخ‌ها

| مسیر فعلی | مسیر پیشنهادی | نقش‌های مجاز و شرط دسترسی |
|---|---|---|
| `/crm` | `/crm` | س، ع، گ، ن، ف |
| `/crm/[id]` | `/crm/[id]` | س، ع، گ، ن، ف؛ در محدودهٔ مشتری |
| `/gallery` | `/crm/gallery` | س، ع، گ، ن، ف |
| `/leads` | `/crm/map-pins` | س، ع، گ، ن |
| `/map` | `/crm/coverage-map` | س، ع، گ، ن، ف |
| `/sales/admin/rating-tags` | `/crm/rating-tags` | س، ع |
| `/sales/complaints` | `/crm/complaints` | س، ع، گ، ف |
| `/sales/data-quality` | `/crm/data-quality` | س، ع، گ |

## فروش

| مسیر فعلی | مسیر پیشنهادی | نقش‌های مجاز و شرط دسترسی |
|---|---|---|
| `/print/price-list` | `/sales/catalogue/print` | س، ع، گ، ن، ف، م، ر |
| `/sales/admin/discounts` | `/sales/discounts` | س، ع |
| `/sales/catalogue` | `/sales/catalogue` | س، ع، گ، ف، م، ر؛ در منوی نقش‌های میدانی |
| `/sales/door-sale` | `/sales/door-sale` | م، ر |
| `/sales/orders` | `/sales/orders` | س، ع، گ، ن، ف |
| `/sales/orders/[id]` | `/sales/orders/[id]` | س، ع، گ، ن، ف؛ در محدودهٔ سفارش |
| `/sales/orders/[id]/invoice` | `/sales/orders/[id]/invoice` | س، ع، گ، ن، ف؛ در محدودهٔ سفارش |
| `/sales/orders/new` | `/sales/orders/new` | س، ع، گ، ن، ف؛ ثبت سفارش نیازمند مجوز فروش است |
| `/sales/products` | `/sales/products` | س، ع، گ، ن، ف |
| `/sales/reps` | `/sales/reps` | س، ع، گ، ن |
| `/sales/reps/[id]` | `/sales/reps/[id]` | س، ع، گ، ن؛ در محدودهٔ نماینده |

## تحویل و انبار

| مسیر فعلی | مسیر پیشنهادی | نقش‌های مجاز و شرط دسترسی |
|---|---|---|
| `/facilities` | `/operations/facilities` | س، ع، گ؛ در منوی س، ع |
| `/planner` | `/operations/route-planner` | س، ع، گ |
| `/print/run/[id]` | `/operations/runs/[id]/print` | س، ع، گ یا رانندهٔ مجاز؛ طبق دسترسی سفر |
| `/sales/batches` | `/operations/batches` | س، ع، گ |
| `/sales/hours` | `/operations/hours` | س، ع، گ |
| `/sales/routing` | `/operations/routing` | س، ع، گ |
| `/sales/schedule` | `/operations/schedule` | س، ع، گ، ن، ف |
| `/sales/stock` | `/operations/stock` | س، ع، گ، ن، ف |
| `/sales/stock/buy-list` | `/operations/stock/buy-list` | س، ع |
| `/sales/stock/on-date` | `/operations/stock/on-date` | س، ع، گ |
| `/sales/stock/orders` | `/operations/stock/orders` | س، ع |

## دریافت و پرداخت

| مسیر فعلی | مسیر پیشنهادی | نقش‌های مجاز و شرط دسترسی |
|---|---|---|
| `/my-expenses` | `/finance/my-expenses` | س، ع، گ، ن، ف، م، ر |
| `/sales/cheques` | `/finance/cheques` | س، ع، گ |
| `/sales/cheques/slips/[id]` | `/finance/cheques/slips/[id]` | س، ع، گ |
| `/sales/commission` | `/finance/commission` | س، ع، گ، ن، ف |
| `/sales/commission/month` | `/finance/commission/month` | س، ع |
| `/sales/payments` | `/finance/payments` | س، ع، گ، ف |

## حسابداری

| مسیر فعلی | مسیر پیشنهادی | نقش‌های مجاز و شرط دسترسی |
|---|---|---|
| `/accounting/balance-sheet` | `/accounting/balance-sheet` | س، ع، ح |
| `/accounting/expenses` | `/accounting/expenses` | س، ع، گ، ح |
| `/accounting/income-statement` | `/accounting/income-statement` | س، ع، ح |
| `/accounting/journal` | `/accounting/journal` | س، ع، گ، ح |
| `/accounting/ledger/[accountId]` | `/accounting/ledger/[accountId]` | س، ع، ح |
| `/accounting/money` | `/accounting/money` | س، ع، ح |
| `/accounting/payables` | `/accounting/payables` | س، ع، ح |
| `/accounting/shareholders` | `/accounting/shareholders` | س، ع |
| `/accounting/suppliers` | `/accounting/suppliers` | س، ع، ح |
| `/accounting/suppliers/[supplierId]` | `/accounting/suppliers/[supplierId]` | س، ع، ح |
| `/accounting/trial-balance` | `/accounting/trial-balance` | س، ع، ح |

## گزارش‌ها

| مسیر فعلی | مسیر پیشنهادی | نقش‌های مجاز و شرط دسترسی |
|---|---|---|
| `/my-share` | `/reports/board` | ذ |
| `/report` | `/reports/coverage` | س، ع، گ، ن |
| `/sales` | `/reports/sales-summary` | س، ع، گ، ن، ف |
| `/sales/dashboard` | `/reports/sales` | س، ع، گ، ن، ف |
| `/sales/forecast` | `/reports/forecast` | س، ع، گ |
| `/sales/lead-sources` | `/reports/lead-sources` | س، ع، گ |
| `/sales/reasons` | `/reports/reasons` | س، ع، گ |

## همکاران

| مسیر فعلی | مسیر پیشنهادی | نقش‌های مجاز و شرط دسترسی |
|---|---|---|
| `/sales/admin/groups` | `/people/groups` | س، ع |
| `/sales/admin/users` | `/people/users` | س، ع |
| در فهرست کارها | `/people/users/[id]` | س، ع برای مدیریت حساب؛ آمار مالی مطابق مجوزهای پرونده |

## تنظیمات سازمان

| مسیر فعلی | مسیر پیشنهادی | نقش‌های مجاز و شرط دسترسی |
|---|---|---|
| `/sales/admin/companies` | `/admin/companies` | س |
| `/sales/admin/data` | `/admin/data` | س، ع |
| `/sales/admin/holidays` | `/admin/holidays` | س، ع |
| `/sales/admin/logins` | `/admin/logins` | س، ع |
| `/sales/admin/rules` | `/admin/rules` | س، ع |
| `/sales/admin/status` | `/admin/status` | س، ع |
| `/sales/admin/storage` | `/admin/storage` | س، ع |

## آموزش و راهنما

| مسیر فعلی | مسیر پیشنهادی | نقش‌های مجاز و شرط دسترسی |
|---|---|---|
| `/sales/academy` | `/learning/academy` | س، ع، گ، ن، ف، م، ر |
| `/sales/academy/lesson/[slug]` | `/learning/academy/lesson/[slug]` | س، ع، گ، ن، ف، م، ر؛ طبق مخاطبان درس |
| `/sales/academy/manage` | `/learning/academy/manage` | س، ع، گ یا مربی مجاز؛ در محدودهٔ درس |

## حساب شخصی

| مسیر فعلی | مسیر پیشنهادی | نقش‌های مجاز و شرط دسترسی |
|---|---|---|
| `/settings/notifications` | `/settings/notifications` | همهٔ نقش‌ها |
| `/settings/security` | `/settings/security` | همهٔ نقش‌ها |
| `/settings/sound` | `/settings/sound` | همهٔ نقش‌ها |
| `/settings/tutorials` | `/settings/tutorials` | همهٔ نقش‌ها |
| `/settings/updates` | `/settings/updates` | همهٔ نقش‌ها |
| `/switch` | `/switch` | س، ع |

## ورود و صفحات سیستمی

| مسیر فعلی | مسیر پیشنهادی | نقش‌های مجاز و شرط دسترسی |
|---|---|---|
| `/` | `/` | هدایت بر اساس نشست و نقش |
| `/login` | `/login` | ورود عمومی |
| `/offline` | `/offline` | صفحهٔ آفلاین عمومی |
| `/password` | `/password` | دارندهٔ نشست طبق جریان تغییر رمز |
| `/start` | `/start` | س، ع، گ، ن، ف، م، ر؛ طبق جریان انتخاب نقش |

## بررسی پیش از تغییر نشانی‌ها

- برای هر مسیر، پیوندهای داخلی، صفحهٔ مادر و نشانگر مقصد فعال را با مسیر پیشنهادی تطبیق دهید.
- کنترل دسترسی مسیر و کنترل دسترسی داده را برای همهٔ نقش‌ها آزمون کنید. شرط‌های سند، سازمان و گروه نیز باید برقرار باشند.
- میانبرهای موبایل و برنامهٔ نصب‌شده، جست‌وجو، آموزش‌ها و پیوندهای اعلان را همراه مسیرها به‌روز کنید.
