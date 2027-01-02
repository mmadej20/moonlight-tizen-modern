/*
 * fec.c -- forward error correction based on Vandermonde matrices
 *
 * (C) 1997-98 Luigi Rizzo (luigi@iet.unipi.it)
 * (C) 2001 Alain Knaff (alain@knaff.lu)
 * (C) 2017 Iwan Timmer (irtimmer@gmail.com)
 *
 * Portions derived from code by Phil Karn (karn@ka9q.ampr.org),
 * Robert Morelos-Zaragoza (robert@spectra.eng.hawaii.edu) and Hari
 * Thirumoorthy (harit@spectra.eng.hawaii.edu), Aug 1995
 *
 * Redistribution and use in source and binary forms, with or without
 * modification, are permitted provided that the following conditions
 * are met:
 *
 * 1. Redistributions of source code must retain the above copyright
 *    notice, this list of conditions and the following disclaimer.
 * 2. Redistributions in binary form must reproduce the above
 *    copyright notice, this list of conditions and the following
 *    disclaimer in the documentation and/or other materials
 *    provided with the distribution.
 *
 * THIS SOFTWARE IS PROVIDED BY THE AUTHORS ``AS IS'' AND
 * ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO,
 * THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A
 * PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE AUTHORS
 * BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY,
 * OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO,
 * PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA,
 * OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY
 * THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR
 * TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT
 * OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY
 * OF SUCH DAMAGE.
 */

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include <assert.h>
#include "rs.h"

#ifdef _MSC_VER
#define NEED_ALLOCA
#define alloca(x) _alloca(x)
#endif

typedef unsigned char gf;

#define GF_BITS  8
#define GF_PP "101110001"
#define GF_SIZE ((1 << GF_BITS) - 1)

#define SWAP(a,b,t) {t tmp; tmp=a; a=b; b=tmp;}

/*
 * USE_GF_MULC, GF_MULC0(c) and GF_ADDMULC(x) can be used when multiplying
 * many numbers by the same constant. In this case the first
 * call sets the constant, and others perform the multiplications.
 * A value related to the multiplication is held in a local variable
 * declared with USE_GF_MULC . See usage in addmul1().
 */
#define USE_GF_MULC register gf * __gf_mulc_
#define GF_MULC0(c) __gf_mulc_ = &gf_mul_table[(c)<<8]
#define GF_ADDMULC(dst, x) dst ^= __gf_mulc_[x]
#define GF_MULC(dst, x) dst = __gf_mulc_[x]

#define gf_mul(x,y) gf_mul_table[(x<<8)+y]

/*
 * To speed up computations, we have tables for logarithm, exponent
 * multiplication and inverse of a number.
 */
static gf gf_exp[2*GF_SIZE];
static int gf_log[GF_SIZE + 1];
static gf inverse[GF_SIZE+1];
#ifdef _MSC_VER
static gf __declspec(align (256)) gf_mul_table[(GF_SIZE + 1)*(GF_SIZE + 1)];
#else
static gf gf_mul_table[(GF_SIZE + 1)*(GF_SIZE + 1)] __attribute__((aligned (256)));
#endif

/*
 * modnn(x) computes x % GF_SIZE, where GF_SIZE is 2**GF_BITS - 1,
 * without a slow divide.
 */
static inline gf modnn(int x) {
    while (x >= GF_SIZE) {
        x -= GF_SIZE;
        x = (x >> GF_BITS) + (x & GF_SIZE);
    }
    return x;
}

static void addmul(gf *dst1, gf *src1, gf c, int sz) {
    USE_GF_MULC;
    if (c != 0) {
        register gf *dst = dst1, *src = src1;
        gf *lim = &dst[sz];

        GF_MULC0(c);
        for (; dst < lim; dst++, src++)
            GF_ADDMULC(*dst, *src);
    }
}

static void mul(gf *dst1, gf *src1, gf c, int sz) {
    USE_GF_MULC;
    if (c != 0) {
        register gf *dst = dst1, *src = src1;
        gf *lim = &dst[sz];
        GF_MULC0(c);
        for (; dst < lim; dst++, src++)
            GF_MULC(*dst , *src);
    } else
        memset(dst1, 0, c);
}

static void init_mul_table(void) {
    int i, j;
    for (i=0; i< GF_SIZE+1; i++)
    for (j=0; j< GF_SIZE+1; j++)
        gf_mul_table[(i<<8)+j] = gf_exp[modnn(gf_log[i] + gf_log[j]) ] ;

    for (j=0; j< GF_SIZE+1; j++)
        gf_mul_table[j] = gf_mul_table[j<<8] = 0;
}

/*
 * initialize the data structures used for computations in GF.
 */
static void generate_gf(void) {
    int i;
    gf mask;

    mask = 1;
    gf_exp[GF_BITS] = 0;
    /*
     * first, generate the (polynomial representation of) powers of \alpha,
     * which are stored in gf_exp[i] = \alpha ** i .
     * At the same time build gf_log[gf_exp[i]] = i .
     * The first GF_BITS powers are simply bits shifted to the left.
     */
    for (i = 0; i < GF_BITS; i++, mask <<= 1) {
        gf_exp[i] = mask;
        gf_log[gf_exp[i]] = i;
        /*
        * If GF_PP[i] == 1 then \alpha ** i occurs in poly-repr
        * gf_exp[GF_BITS] = \alpha ** GF_BITS
        */
        if (GF_PP[i] == '1')
            gf_exp[GF_BITS] ^= mask;
    }
    /*
     * now gf_exp[GF_BITS] = \alpha ** GF_BITS is complete, so can als
     * compute its inverse.
     */
    gf_log[gf_exp[GF_BITS]] = GF_BITS;
    /*
     * Poly-repr of \alpha ** (i+1) is given by poly-repr of
     * \alpha ** i shifted left one-bit and accounting for any
     * \alpha ** GF_BITS term that may occur when poly-repr of
     * \alpha ** i is shifted.
     */
    mask = 1 << (GF_BITS - 1) ;
    for (i = GF_BITS + 1; i < GF_SIZE; i++) {
        if (gf_exp[i - 1] >= mask)
            gf_exp[i] = gf_exp[GF_BITS] ^ ((gf_exp[i - 1] ^ mask) << 1);
        else
            gf_exp[i] = gf_exp[i - 1] << 1;

        gf_log[gf_exp[i]] = i;
    }
    /*
     * log(0) is not defined, so use a special value
     */
    gf_log[0] = GF_SIZE;
    /* set the extended gf_exp values for fast multiply */
    for (i = 0; i < GF_SIZE; i++)
        gf_exp[i + GF_SIZE] = gf_exp[i];

    /*
     * again special cases. 0 has no inverse. This used to
     * be initialized to GF_SIZE, but it should make no difference
     * since noone is supposed to read from here.
     */
    inverse[0] = 0;
    inverse[1] = 1;
    for (i=2; i<=GF_SIZE; i++)
        inverse[i] = gf_exp[GF_SIZE-gf_log[i]];
}

/*
 * invert_mat() takes a matrix and produces its inverse
 * k is the size of the matrix.
 * (Gauss-Jordan, adapted from Numerical Recipes in C)
 * Return non-zero if singular.
 */
static int invert_mat(gf *src, int k) {
    gf c, *p;
    int irow, icol, row, col, i, ix;

    int error = 1;
#ifdef NEED_ALLOCA
    int *indxc = alloca(k*sizeof(int));
    int *indxr = alloca(k*sizeof(int));
    int *ipiv = alloca(k*sizeof(int));
    gf *id_row = alloca(k*sizeof(gf));
#else
    int indxc[k];
    int indxr[k];
    int ipiv[k];
    gf id_row[k];
#endif

    memset(id_row, 0, k*sizeof(gf));
    /*
     * ipiv marks elements already used as pivots.
     */
    for (i = 0; i < k; i++)
        ipiv[i] = 0;

    for (col = 0; col < k; col++) {
        gf *pivot_row;
        /*
         * Zeroing column 'col', look for a non-zero element.
         * First try on the diagonal, if it fails, look elsewhere.
         */
        irow = icol = -1;
        if (ipiv[col] != 1 && src[col*k + col] != 0) {
            irow = col;
            icol = col;
            goto found_piv;
        }
        for (row = 0; row < k; row++) {
            if (ipiv[row] != 1) {
                for (ix = 0; ix < k; ix++) {
                    if (ipiv[ix] == 0) {
                        if (src[row*k + ix] != 0) {
                            irow = row;
                            icol = ix;
                            goto found_piv;
                        }
                    } else if (ipiv[ix] > 1) {
                        fprintf(stderr, "singular matrix\n");
                        goto fail;
                    }
                }
            }
        }
        if (icol == -1) {
            fprintf(stderr, "XXX pivot not found!\n");
            goto fail ;
        }
        
        found_piv:
        ++(ipiv[icol]);
        /*
         * swap rows irow and icol, so afterwards the diagonal
         * element will be correct. Rarely done, not worth
         * optimizing.
         */
        if (irow != icol) {
            for (ix = 0; ix < k; ix++) {
                SWAP(src[irow*k + ix], src[icol*k + ix], gf);
            }
        }
        indxr[col] = irow;
        indxc[col] = icol;
        pivot_row = &src[icol*k];
        c = pivot_row[icol];
        if (c == 0) {
            fprintf(stderr, "singular matrix 2\n");
            goto fail;
        } else if (c != 1 ) {
            /*
             * this is done often , but optimizing is not so
             * fruitful, at least in the obvious ways (unrolling)
             */
            c = inverse[ c ];
            pivot_row[icol] = 1;
            for (ix = 0; ix < k; ix++)
                pivot_row[ix] = gf_mul(c, pivot_row[ix]);
        }
        /*
         * from all rows, remove multiples of the selected row
         * to zero the relevant entry (in fact, the entry is not zero
         * because we know it must be zero).
         * (Here, if we know that the pivot_row is the identity,
         * we can optimize the addmul).
         */
        id_row[icol] = 1;
        if (memcmp(pivot_row, id_row, k*sizeof(gf)) != 0) {
            for (p = src, ix = 0 ; ix < k ; ix++, p += k) {
                if (ix != icol) {
                    c = p[icol];
                    p[icol] = 0;
                    addmul(p, pivot_row, c, k);
                }
            }
        }
        id_row[icol] = 0;
    }
    for (col = k-1 ; col >= 0 ; col-- ) {
        if (indxr[col] <0 || indxr[col] >= k)
            fprintf(stderr, "AARGH, indxr[col] %d\n", indxr[col]);
        else if (indxc[col] <0 || indxc[col] >= k)
            fprintf(stderr, "AARGH, indxc[col] %d\n", indxc[col]);
        else
            if (indxr[col] != indxc[col] ) {
                for (row = 0 ; row < k ; row++ )
                    SWAP( src[row*k + indxr[col]], src[row*k + indxc[col]], gf);
            }
    }
    error = 0;

    fail:
    return error ;
}

/* copy from golang rs version */
static inline int code_some_shards(gf* matrixRows, gf** inputs, gf** outputs, int dataShards, int outputCount, int byteCount) {
    gf* in;
    int iRow, c;
    for (c = 0; c < dataShards; c++) {
        in = inputs[c];
        for (iRow = 0; iRow < outputCount; iRow++) {
            if (0 == c)
                mul(outputs[iRow], in, matrixRows[iRow*dataShards+c], byteCount);
            else
                addmul(outputs[iRow], in, matrixRows[iRow*dataShards+c], byteCount);
        }
    }

    return 0;
}

void reed_solomon_init(void) {
    generate_gf();
    init_mul_table();
}

reed_solomon* reed_solomon_new(int data_shards, int parity_shards) {
    if (data_shards <= 0 || parity_shards <= 0 || data_shards + parity_shards > DATA_SHARDS_MAX)
        return NULL;

    reed_solomon* rs = calloc(1, sizeof(reed_solomon));
    if (rs == NULL)
        return NULL;
    rs->data_shards = data_shards;
    rs->parity_shards = parity_shards;
    rs->shards = data_shards + parity_shards;

    // Row j holds what parity packet j is made of: its coefficient for each data packet
    rs->parity = malloc(parity_shards * data_shards);
    if (rs->parity == NULL) {
        free(rs);
        return NULL;
    }
    for (int j = 0; j < parity_shards; j++) {
        for (int i = 0; i < data_shards; i++)
            rs->parity[j * data_shards + i] = inverse[(parity_shards + i) ^ j];
    }
    return rs;
}

void reed_solomon_release(reed_solomon* rs) {
    if (NULL != rs) {
        if (NULL != rs->parity)
            free(rs->parity);

        free(rs);
    }
}

/**
 * encode a big size of buffer
 * input:
 * rs
 * nr_shards: assert(0 == nr_shards % rs->shards)
 * shards[nr_shards][block_size]
 * */
int reed_solomon_encode(reed_solomon* rs, unsigned char** shards, int nr_shards, int block_size) {
    unsigned char** data_blocks;
    unsigned char** fec_blocks;
    int i, ds = rs->data_shards, ps = rs->parity_shards, ss = rs->shards;
    i = nr_shards / ss;
    data_blocks = shards;
    fec_blocks = &shards[(i*ds)];

    for (i = 0; i < nr_shards; i += ss) {
        code_some_shards(rs->parity, data_blocks, fec_blocks, rs->data_shards, rs->parity_shards, block_size);
        data_blocks += ds;
        fec_blocks += ps;
    }
    return 0;
}

// Four bytes at once, wherever they lie (the sums of the repair aren't aligned if the size is no multiple of 4) and
// whatever they hold
typedef unsigned int __attribute__((__may_alias__, __aligned__(1))) word_t;

// How many words a round of sumOfProducts() takes, so that its 32 sums (8 KB) stay in the first level cache
#define SUM_WORDS 64

// out = start + coeff[0] * in[0] + ... in GF(256), over size bytes. A table lookup per byte is slow without SIMD, so this
// adds (XOR) four bytes at once: every packet goes into the sum of the low and into the sum of the high 4-bit digit of
// its coefficient, and only these 2 * 15 sums are multiplied, bit by bit from the highest one. That takes the same time
// for few packets as for many, so fewer than 16 (a block of the sound, a small frame) go through the table.
static void sumOfProducts(gf* out, const gf* start, gf** in, const gf* coeff, int count, int size) {
    if (count < 16) {
        memcpy(out, start, size);
        for (int i = 0; i < count; i++)
            addmul(out, in[i], coeff[i], size);
        return;
    }
    int words = size / 4;
    for (int at = 0; at < words; at += SUM_WORDS) {
        unsigned int sum[32][SUM_WORDS];
        int n = words - at < SUM_WORDS ? words - at : SUM_WORDS;
        memset(sum, 0, sizeof(sum));
        for (int i = 0; i < count; i++) {
            const word_t* w = (const word_t*)in[i] + at;
            unsigned int* low = sum[coeff[i] & 15];
            unsigned int* high = sum[16 + (coeff[i] >> 4)];
            for (int k = 0; k < n; k++) {
                low[k] ^= w[k];
                high[k] ^= w[k];
            }
        }
        for (int k = 0; k < n; k++) {
            unsigned int r = 0;
            for (int bit = 7; bit >= 0; bit--) {
                r = ((r & 0x7f7f7f7fu) << 1) ^ (((r >> 7) & 0x01010101u) * 0x1d);
                for (int digit = 1; digit < 16; digit++) {
                    if (digit >> (bit & 3) & 1)
                        r ^= sum[(bit & 4) * 4 + digit][k];
                }
            }
            ((word_t*)out)[at + k] = r ^ ((const word_t*)start)[at + k];
        }
    }
    // The last 1 to 3 bytes of a size that is not a multiple of 4
    for (int k = words * 4; k < size; k++) {
        gf r = start[k];
        for (int i = 0; i < count; i++)
            r ^= gf_mul_table[(coeff[i] << 8) + in[i][k]];
        out[k] = r;
    }
}

/**
 * Repair the lost data packets of one block
 * input:
 * rs
 * shards[nr_shards][block_size]: the data packets, then the parity packets (nr_shards is rs->shards)
 * marks[nr_shards]: marks a lost packet, whose buffer gets the repaired bytes if it is a data packet
 * Returns 0, or -1 if the block can't be repaired: fewer parity packets arrived than data packets were lost, nr_shards
 * isn't rs->shards, or no memory is left (then no buffer is touched).
 *
 * Only the lost packets are unknown, so this solves a system with one equation (parity packet) for each of them,
 * instead of inverting a matrix with a row for every data packet of the block.
 * */
int reed_solomon_reconstruct(reed_solomon* rs, unsigned char** shards, unsigned char* marks, int nr_shards, int block_size) {
    int ds = rs->data_shards, ps = rs->parity_shards;
    int lost[DATA_SHARDS_MAX], rows[DATA_SHARDS_MAX], here[DATA_SHARDS_MAX];
    int lostCount = 0, rowCount = 0, hereCount = 0;

    if (nr_shards != rs->shards)
        return -1;

    for (int i = 0; i < ds; i++) {
        if (marks[i])
            lost[lostCount++] = i;
        else
            here[hereCount++] = i;
    }
    if (lostCount == 0)
        return 0;

    // One parity packet that arrived for each lost data packet
    for (int j = 0; j < ps && rowCount < lostCount; j++) {
        if (!marks[ds + j])
            rows[rowCount++] = j;
    }
    if (rowCount < lostCount)
        return -1;

    // The equations of these parity packets for the lost packets alone, solved
    gf solve[lostCount * lostCount];
    for (int r = 0; r < lostCount; r++) {
        for (int i = 0; i < lostCount; i++)
            solve[r * lostCount + i] = rs->parity[rows[r] * ds + lost[i]];
    }
    if (invert_mat(solve, lostCount) != 0)
        return -1;

    // What is left of each of these parity packets without the data packets that arrived, then the lost packets from it
    gf* sums = malloc(lostCount * block_size);
    if (sums == NULL)
        return -1;
    gf *in[DATA_SHARDS_MAX], coeff[DATA_SHARDS_MAX];
    for (int i = 0; i < hereCount; i++)
        in[i] = shards[here[i]];
    for (int r = 0; r < lostCount; r++) {
        for (int i = 0; i < hereCount; i++)
            coeff[i] = rs->parity[rows[r] * ds + here[i]];
        sumOfProducts(&sums[r * block_size], shards[ds + rows[r]], in, coeff, hereCount, block_size);
    }
    for (int i = 0; i < lostCount; i++) {
        memset(shards[lost[i]], 0, block_size);
        for (int r = 0; r < lostCount; r++)
            addmul(shards[lost[i]], &sums[r * block_size], solve[i * lostCount + r], block_size);
    }
    free(sums);
    return 0;
}
