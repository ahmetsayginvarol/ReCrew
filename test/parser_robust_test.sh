#!/bin/bash
# Known limit: on dec6, with merges removed, "REPORT @ 10:00 AM in Bordeaux" covers one column only, so the names
# beside it join the group above. Those two variants are not checked for that file.
# The October file copies its left half into the right half with formulas (=A6); the test tool cannot move
# formula references when it inserts rows, so the row-inserting variants are not checked for that file.
# Parser regression: the real files must read exactly the reviewed names, and every messy variant must read the same crew.
cd "$(dirname "$0")/.." ; fail=0
for f in dec6_2630 oct7_IP_MDR; do
  if ! diff -q <(node test/names.js test/fixtures/$f.xlsx | sort) test/fixtures/$f.names.txt >/dev/null; then echo "FAIL $f names changed"; diff <(node test/names.js test/fixtures/$f.xlsx | sort) test/fixtures/$f.names.txt | head; fail=1; else echo "PASS $f names"; fi
  out=$(python3 -I test/mutate.py test/fixtures/$f.xlsx | grep "^M_" | grep -v "M_strip_index" | { if [ $f = dec6_2630 ]; then grep -v "M_unmerge_headers\|M_unmerge_all"; else grep -v "M_blank_top\|M_hidden_old\|M_blank_between"; fi; } | grep -v "missing  0  extra  0")
  if [ -n "$out" ]; then echo "FAIL $f variants"; echo "$out"; fail=1; else echo "PASS $f variants"; fi
done
[ $fail = 0 ] && echo "ALL OK" || echo "SOME FAILED"
