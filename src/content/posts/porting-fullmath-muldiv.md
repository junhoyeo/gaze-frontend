---
title: "Porting FullMath mulDiv to Gno"
description: "Our old mulDiv aborted on many valid inputs. We replaced it with Remco Bloemen's 512-bit mulDiv, the algorithm in Uniswap v3 FullMath, and checked the Gno port against exact integers."
pubDate: 2026-12-12
order: 2
---

Gaze's math package computes $\lfloor a \cdot b / d \rfloor$ in many places. `MulBps`, which applies a basis-point rate to an amount, calls `MulDiv`. The Solidity sources use `MulDivUp` for quantities that must not round in the caller's favor, such as the collateral a buyer owes.

The package mirrors Solidity 0.8's checked arithmetic on top of the pure Gno `uint256` type from `gno.land/p/onbloc/uint256/v0`. The goal is that the port never wraps silently where the Solidity source would revert.

Pull request #1 replaced our two-step `MulDiv` with a port of [Remco Bloemen's mulDiv](https://xn--2-umb.com/21/muldiv/), the algorithm in Uniswap v3's FullMath. This post walks through the port step by step and explains how a review checked it. The review found no issues.

## The old mulDiv aborted on valid inputs

The old code split $a$ by the divisor, $a = q \cdot d + r$, and used this identity:

$$
\left\lfloor \frac{a \cdot b}{d} \right\rfloor = q \cdot b + \left\lfloor \frac{r \cdot b}{d} \right\rfloor
$$

The identity is exact. The code, abridged:

```go
	q, r = q.DivMod(a, denominator, r)
	hi, ovf1 := new(uint256.Uint).MulOverflow(q, b)
	if ovf1 {
		errors.Fail(errors.Overflow, "mulDiv overflow")
	}
	lo, ovf2 := new(uint256.Uint).MulOverflow(r, b)
	if ovf2 {
		errors.Fail(errors.Overflow, "mulDiv overflow")
	}
	loDiv := new(uint256.Uint).Div(lo, denominator)
	return Add(hi, loDiv)
```

Both partial products must fit in 256 bits, even when the final quotient fits. Take $a = b = 2^{200}$ and $d = 2^{200} + 1$. The first step gives $q = 0$ and $r = 2^{200}$, so $r \cdot b = 2^{400}$ does not fit and the call aborts. The answer, $2^{200} - 1$, fits. The old `MulDivUp` was stricter: it aborted whenever $a \cdot b$ did not fit in 256 bits.

## The new algorithm, step by step

The product $p = a \cdot b$ needs up to 512 bits. The code keeps it as two 256-bit limbs, a high limb $h$ and a low limb $\ell$:

$$
p = h \cdot 2^{256} + \ell, \qquad 0 \le \ell < 2^{256}
$$

The arithmetic deliberately wraps modulo $2^{256}$ after each operation. The `uint256` methods also write their result into the receiver, so `low.Sub(low, remainder)` changes `low` in place. The excerpts below are from `p/gaze/math/math.gno` at commit `d7ef022`.

### Step 0: the fast path

```go
	if denominator.IsZero() {
		return uint256.Zero()
	}
	low, overflow := new(uint256.Uint).MulOverflow(a, b)
	if !overflow {
		return new(uint256.Uint).Div(low, denominator)
	}
	quotient, _ := mulDivWide(a, b, denominator, low)
	return quotient
```

A zero denominator returns 0. That is this helper's existing contract, and the port keeps it. If the product fits, one division is enough. Otherwise `low` holds the low limb $\ell$, and `mulDivWide` does the rest.

### Step 1: recover the high limb

```go
	modulus := new(uint256.Uint).SetAllOne()
	mm := new(uint256.Uint).MulMod(a, b, modulus)
	high := new(uint256.Uint).Sub(mm, low)
	if mm.Lt(low) {
		high.Sub(high, uint256.One())
	}
```

`MulMod` computes the product modulo $2^{256} - 1$. Because $2^{256} \equiv 1 \pmod{2^{256} - 1}$:

$$
m = p \bmod (2^{256} - 1) = (h + \ell) \bmod (2^{256} - 1)
$$

So $h = m - \ell$ when $m \ge \ell$. When $m < \ell$, the true value is $m - \ell + 2^{256} - 1$. The wrapped subtraction already added $2^{256}$, so the code subtracts 1 more.

### Step 2: check that the quotient fits

```go
	if high.Gte(denominator) {
		errors.Fail(errors.Overflow, "mulDiv overflow")
	}
```

$$
\left\lfloor \frac{p}{d} \right\rfloor < 2^{256} \iff p < d \cdot 2^{256} \iff h < d
$$

This is the only abort left in `MulDiv`. It fires exactly when the answer does not fit.

### Step 3: subtract the remainder

```go
	remainder := new(uint256.Uint).MulMod(a, b, denominator)
	if remainder.Gt(low) {
		high.Sub(high, uint256.One())
	}
	low.Sub(low, remainder)
```

With $r = p \bmod d$, the number $p - r$ is a multiple of $d$, so the rest of the division is exact. The 512-bit subtraction borrows 1 from $h$ when $r > \ell$.

### Step 4: divide out the powers of two

```go
	twos := new(uint256.Uint).And(denominator, new(uint256.Uint).Neg(denominator))
	divisor := new(uint256.Uint).Div(denominator, twos)
	low.Div(low, twos)
	shift := new(uint256.Uint).Div(new(uint256.Uint).Neg(twos), twos)
	shift.Add(shift, uint256.One())
	low.Or(low, new(uint256.Uint).Mul(high, shift))
```

`twos` is `d & -d`, which equals $2^k$, the largest power of two that divides $d$. The odd part is $d' = d / 2^k$. Dividing `low` by $2^k$ shifts it right by $k$ bits, which leaves its top $k$ bits empty. The low $k$ bits of the high limb belong there. The code moves them with one multiplication:

$$
\frac{2^{256} - 2^k}{2^k} + 1 = 2^{256 - k}
$$

When $d$ is odd, $k = 0$ and the multiplier wraps to 0, so nothing moves. After this step, `low` holds $(p - r) / 2^k$ modulo $2^{256}$. That is all the algorithm needs, because the quotient fits in 256 bits.

### Step 5: invert the odd part

```go
	inverse := new(uint256.Uint).Xor(new(uint256.Uint).Mul(I64(3), divisor), I64(2))
	for i := 0; i < 6; i++ {
		correction := new(uint256.Uint).Sub(I64(2), new(uint256.Uint).Mul(divisor, inverse))
		inverse.Mul(inverse, correction)
	}
```

An odd number has an inverse modulo $2^{256}$. The seed $x_0 = (3d') \oplus 2$, three times $d'$ xor 2, is correct modulo 16, that is, in its low 4 bits. Each Newton step doubles the number of correct bits:

$$
x_{i+1} = x_i \, (2 - d' x_i)
$$

If $d' x_i = 1 + e$ and $2^n$ divides $e$, then $d' x_{i+1} = (1 + e)(1 - e) = 1 - e^2$, and $2^{2n}$ divides $e^2$. Six steps take 4 correct bits to $4 \cdot 2^6 = 256$.

### Step 6: multiply

```go
	return new(uint256.Uint).Mul(low, inverse), remainder
```

$$
q = \frac{p - r}{d} = \frac{(p - r) / 2^k}{d'} \equiv \text{low} \cdot x_6 \pmod{2^{256}}
$$

Step 2 guaranteed $q < 2^{256}$, so the product modulo $2^{256}$ is $q$ itself.

## Rounding up

`mulDivWide` also returns the remainder from step 3, so `MulDivUp` reuses it:

```go
	if overflow {
		quotient, remainder = mulDivWide(a, b, denominator, low)
	} else {
		quotient, remainder = new(uint256.Uint).DivMod(low, denominator, new(uint256.Uint))
	}
	if remainder.IsZero() {
		return quotient
	}
	return Add(quotient, uint256.One())
```

`Add` is checked. `MulDivUp` therefore aborts when the rounded quotient does not fit, even if the floor fits. It also aborts on a zero divisor, as it did before.

## How we checked it

An independent review compared the port with exact Python integers:

| Target | Vectors |
| --- | --- |
| `MulDiv` and `MulDivUp` | 8,577 |
| onbloc `uint256` `MulMod`, called directly | 3,969 |

The result was 0 mismatches, 0 unexpected aborts and 0 missing aborts. The 8,577 include 1,000 earlier vectors whose expected values were re-checked. The port relies on two `MulMod` calls that must be exact for a 512-bit product, and the review tested `MulMod` on its own as well.

An unexpected abort means the port aborted although the exact result fits in 256 bits. A missing abort means the exact result does not fit, but the port returned a value.

The vectors cover these classes:

| Class | What it exercises |
| --- | --- |
| $d = 1$ | The quotient is the product itself, so every product that needs more than 256 bits must abort |
| Powers of two up to $2^{255}$ | The odd part is 1, and step 4 does all the work |
| $d = 2^{256} - 1$ | The largest divisor, equal to the modulus of step 1 |
| $a \cdot b$ exactly $2^{256}$, and $\pm 1$ | The product just fits, or just reaches the high limb |
| Results equal to $2^{256} - 1$ | The largest quotient that fits |
| $h = d - 1$ | The largest high limb that passes step 2 |
| Zero operands | $a = 0$ or $b = 0$ |
| Odd and even $d$ | Step 4 with and without a power of two |
| Random 512-bit products | General inputs |

The review also compared the code with FullMath and Solady line by line, and it matched. No caller relied on the old abort behavior, and the zero-denominator contract of `MulDiv` (returns 0) is unchanged.

## Tests in the pull request

The pull request adds tests to the Gno suite:

- Five reference cases, with expected values computed independently in arbitrary-precision integers. They use odd and even divisors that both need the full-width product. Each case checks the floor, the floor with the operands swapped, the ceiling, and that no input changed.
- Two abort cases: `MulDiv` of $(2^{256} - 1)^2$ by 1, and a `MulDivUp` whose floor fits while rounding up exceeds the maximum.
- `MulDivUp` with a zero divisor must abort.

The first reference case is $n^2 / (n + 1) = n - 1$ with remainder 1, for $n = 2^{200}$. There, subtracting the remainder borrows from the high limb in step 3. It is also the input from the start of this post that the old code rejected.

## Not verified

- How the 8,577 vectors split across the classes.
- The gas cost of the wide path in Gno.

## Records

- `d7ef022` identifies the source for the excerpts above. The Onyx deployment reuses the [math library](https://onyx.testnets.gno.land/p/g1v8krx65gcmn0329ar5as27veh9fljqhrf20jkl/gaze/math) across both versions of the realms. Compare [`MulDiv`](https://github.com/junhoyeo/gaze/blob/a34e497724b4c4574cad38c4173d93e0fb9cf519/p/gaze/math/math.gno#L150) with [`MulDivUp`](https://github.com/junhoyeo/gaze/blob/a34e497724b4c4574cad38c4173d93e0fb9cf519/p/gaze/math/math.gno#L221): the latter adds one when the division leaves a remainder.
- The algorithm follows [Remco Bloemen's mulDiv](https://xn--2-umb.com/21/muldiv/) and Uniswap v3-core FullMath (MIT).
