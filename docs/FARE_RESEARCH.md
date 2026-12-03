# Addis Ababa Transit Fare & Concession Research

**Status:** Simulated affordability model (`Simulated payments` — no live Telebirr or bank integration).

## 1. Observed Public Transit Fares in Addis Ababa (Sourced)

| Mode | Distance Band | Observed Fare (ETB) | Source |
| :--- | :--- | :--- | :--- |
| **Anbessa / Sheger City Bus** | Short (up to ~8 km) | **~10 ETB** | Addis Ababa Transport Bureau tariff summaries (2025/2026) |
| **Anbessa / Sheger City Bus** | Medium (~8–20 km) | **15–25 ETB** | Addis Ababa Transport Bureau tariff summaries (2025/2026) |
| **Anbessa / Sheger City Bus** | Long cross-city (30–45 km) | **30–60 ETB** | Addis Ababa Transport Bureau tariff summaries (2025/2026) |
| **Minibus Taxi (Blue-and-White)** | Short (up to 2.5 km) | **~10 ETB** | Addis Ababa Transport Bureau tariff summaries (2025/2026) |
| **Minibus Taxi (Blue-and-White)** | Short-to-medium (5–10 km) | **20–25 ETB** | Addis Ababa Transport Bureau tariff summaries (2025/2026) |
| **Minibus Taxi (Blue-and-White)** | Long crosstown (15–30+ km) | **35–65+ ETB** | Addis Ababa Transport Bureau tariff summaries (2025/2026) |
| **Minibus Taxi (Wheelchair / Caregiver)** | Any | **Double tariffs** often charged informally | [Inclusive Mobility Market in Ethiopia.pdf](../Inclusive%20Mobility%20Market%20in%20Ethiopia.pdf) |
| **Ride-Hailing (2026 Modeled Avg.)** | Urban trip | **421 ETB ($2.57 USD)** | [Inclusive Mobility Market in Ethiopia.pdf](../Inclusive%20Mobility%20Market%20in%20Ethiopia.pdf) |

## 2. Existing Concession Fares for Students & Persons with Disabilities

- **Finding:** Anbessa and Sheger fares are generally subsidized across all riders, and **no universal, institutionalized smart-card or fare concession currently exists** for general students or persons with disabilities on public buses (though targeted schemes such as public-school teacher transport and university shuttles exist, and only **1.5%** of Ethiopian PWDs receive disability allowances per the 2024/25 National Survey).
- **Consequence for This Prototype:** All concession discounts, monthly caps, and voucher amounts in `packages/shared/src/affordability.ts` (`CONCESSION_CONFIG`) are explicitly marked as **`ASSUMPTION`** with **`TODO`** placeholders pending policy confirmation with the Addis Ababa City Transport Bureau, Ministry of Education, and donor/NGO partners.
