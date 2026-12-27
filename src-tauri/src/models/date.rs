use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum CalendarKind {
    #[default]
    Gregorian,
    Lunar,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum DatePrecision {
    #[default]
    Exact,
    Year,
    Month,
    Circa,
    Before,
    After,
    Between,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct FlexDate {
    pub calendar: CalendarKind,
    pub precision: DatePrecision,
    pub year: Option<i32>,
    pub month: Option<u8>,
    pub day: Option<u8>,
    pub is_leap_month: Option<bool>,
    pub end_year: Option<i32>,
    pub raw_text: Option<String>,
}

impl FlexDate {
    pub fn exact(year: i32, month: u8, day: u8) -> Self {
        Self {
            calendar: CalendarKind::Gregorian,
            precision: DatePrecision::Exact,
            year: Some(year),
            month: Some(month),
            day: Some(day),
            is_leap_month: None,
            end_year: None,
            raw_text: None,
        }
    }

    pub fn year_only(year: i32) -> Self {
        Self {
            calendar: CalendarKind::Gregorian,
            precision: DatePrecision::Year,
            year: Some(year),
            month: None,
            day: None,
            is_leap_month: None,
            end_year: None,
            raw_text: None,
        }
    }

    pub fn circa(year: i32, raw_text: Option<&str>) -> Self {
        Self {
            calendar: CalendarKind::Gregorian,
            precision: DatePrecision::Circa,
            year: Some(year),
            month: None,
            day: None,
            is_leap_month: None,
            end_year: None,
            raw_text: raw_text.map(str::to_string),
        }
    }

    pub fn lunar(year: i32, month: Option<u8>, day: Option<u8>, raw_text: &str) -> Self {
        let precision = match (month, day) {
            (Some(_), Some(_)) => DatePrecision::Exact,
            (Some(_), None) => DatePrecision::Month,
            _ => DatePrecision::Year,
        };
        Self {
            calendar: CalendarKind::Lunar,
            precision,
            year: Some(year),
            month,
            day,
            is_leap_month: Some(false),
            end_year: None,
            raw_text: Some(raw_text.to_string()),
        }
    }
}
