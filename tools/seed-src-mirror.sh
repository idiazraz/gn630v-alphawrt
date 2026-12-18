#!/bin/sh
# SPDX-License-Identifier: GPL-2.0-only
# Copyright (C) 2026 Razman Zaidi
# Local mirrors of the sources OpenNPU builds from, which only
# sirherobrine23.com.br serves (a full clone from there takes hours). The
# GCC and binutils forks share their history with the GitHub mirrors of
# upstream (GitHub, sourceware), so only the fork commits come from sirherobrine23.com.br.
# build.sh uses the mirrors when they exist.
#
#   tools/seed-src-mirror.sh [dir]     default: ~/.cache/alphawrt-src
set -eu
FJ=https://sirherobrine23.com.br/airoha
DIR=${1:-$HOME/.cache/alphawrt-src}
mkdir -p "$DIR" && cd "$DIR"

# name, GitHub mirror (empty: none), branch to seed from, fork commit
seed() {
	[ -d "$1.git" ] || if [ -n "$2" ]; then
		git clone -q --bare --single-branch -b "$3" "$2" "$1.git"
	else
		git clone -q --bare "$FJ/$1.git" "$1.git"
	fi
	[ -z "$4" ] && return
	git -C "$1.git" fetch -q "$FJ/$1.git" "$4"
	git -C "$1.git" update-ref refs/heads/alphawrt-pin FETCH_HEAD
}

# Note: the commits OpenNPU's Makefile pins; update with it
seed gcc https://github.com/gcc-mirror/gcc.git releases/gcc-14 da3eb5078c2ab9d081dd00032de9c363b046ca50
seed binutils https://sourceware.org/git/binutils-gdb.git master 5fe3f4fe261bd6dc91fc4b04d07e9622ba27dfa8
seed OpenNPU '' '' ''
