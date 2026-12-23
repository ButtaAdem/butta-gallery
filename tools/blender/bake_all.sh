#!/bin/bash
# Bakes every part under every light, one after the other. bash bake_all.sh PYTHON hall.blend OUTDIR [SAMPLES]
D=$(dirname "$0"); N=${4:-48}
for p in bay entry room; do for w in lamp sky sun; do
  s=2048; [ $w = sun ] && s=1024
  $1 $D/bake.py $2 $w $p $3 $s $N 2>&1 | grep -E "done|rror"
done; done; for w in lamp sky sun; do $1 $D/probe.py $2 $w $3 2>&1 | grep -E "^probe|rror"; done; echo ALLDONE
