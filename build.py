#!/usr/bin/env python3
"""Compile the editable files in core/data/ and topic/data/ into the files the page loads, built/, and check them.

core/scripts/builder.py does it, and says what it writes; what belongs to this map's topic is in topic/scripts/.

Usage:
  python3 build.py          # rebuild
  python3 build.py --check  # fail if the files are out of date
  python3 build.py --names       # list converted names that have not been read through
  python3 build.py --names-read  # record that the names listed have been read through
"""
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [os.path.join(HERE, "core", "scripts"), os.path.join(HERE, "topic", "scripts")]
import builder  # noqa: E402
import topic  # noqa: E402

if __name__ == "__main__":
    builder.build(topic, sys.argv[1:])
