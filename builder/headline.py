"""Headline template (PRD pipeline step 7). No model in P0."""

import math

TEMPLATE = "{count} tokens named for {theme} launched in {window}."


def window_minutes(first, last):
    """Minutes from the first launch to the last, rounded up, at least 1."""
    return max(1, math.ceil((last - first).total_seconds() / 60))


def format_window(minutes):
    hours, mins = divmod(minutes, 60)
    parts = []
    if hours:
        parts.append(f"{hours} hour{'s' if hours != 1 else ''}")
    if mins:
        parts.append(f"{mins} minute{'s' if mins != 1 else ''}")
    return " ".join(parts)


def write(count, theme, minutes):
    return TEMPLATE.format(count=f"{count:,}", theme=theme, window=format_window(minutes))
