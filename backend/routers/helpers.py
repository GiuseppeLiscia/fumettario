import re


def number_key(number: str):
    match = re.match(r"\s*(\d+)", number)
    return (0, int(match.group(1)), number) if match else (1, 0, number)
