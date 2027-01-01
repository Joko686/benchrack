import sys

if "--version" in sys.argv:
    print("tally 2.0.0")
elif "--help" in sys.argv:
    print("usage: tally.py [--version] FILE")
else:
    with open(sys.argv[-1], encoding="utf-8") as source:
        numbers = [int(line) for line in source]
    if "--list" in sys.argv:
        print("tally 2.0.0", *numbers, sep="\n")
    print(f"{len(numbers)} numbers, sum {sum(numbers)}")
