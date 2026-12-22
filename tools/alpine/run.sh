#!/bin/bash
# run.sh OUT scale spp : every layer and season, one after another (Blender already uses all cores)
D=$(dirname "$0"); for l in ${5:-near far mask}; do for s in ${4:-spring summer autumn winter}; do ${PY:-python3} $D/bake.py $1 $l $s $2 $3 2>&1 | grep -E "Error|error|line "; echo "$l $s done"; done; done
