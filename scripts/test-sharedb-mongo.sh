#!/bin/bash
set -e

TARBALL=$(npm pack --silent)
cd ../
git clone https://github.com/share/sharedb-mongo.git
cd sharedb-mongo
npm install --legacy-peer-deps ../sharedb/$TARBALL
npm install --legacy-peer-deps
npm test
